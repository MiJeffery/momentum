import Foundation
import SQLite3

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class LocalDatabase {
    private var db: OpaquePointer?
    private let queue = DispatchQueue(label: "momentum.sqlite.queue")
    private var setupError: Error?

    init(path: String? = nil) {
        do {
            guard sqlite3_open(path ?? Self.databaseURL().path, &db) == SQLITE_OK else {
                throw databaseError()
            }
            sqlite3_busy_timeout(db, 1000)
            try execute("PRAGMA journal_mode=WAL")
            try transaction { try createTables() }
        } catch {
            setupError = error
        }
    }

    deinit {
        if let db { sqlite3_close(db) }
    }

    private static func databaseURL() -> URL {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = appSupport.appendingPathComponent("Momentum", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("momentum.sqlite")
    }

    private func databaseError() -> NSError {
        let code = sqlite3_errcode(db)
        return NSError(domain: "Momentum.SQLite", code: Int(code),
                       userInfo: [NSLocalizedDescriptionKey: String(cString: sqlite3_errstr(code))])
    }

    private func execute(_ sql: String) throws {
        if let setupError { throw setupError }
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw databaseError() }
    }

    private func transaction<T>(_ body: () throws -> T) throws -> T {
        try execute("BEGIN IMMEDIATE")
        do {
            let value = try body()
            try execute("COMMIT")
            return value
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    private func statement<T>(_ sql: String, _ body: (OpaquePointer) throws -> T) throws -> T {
        if let setupError { throw setupError }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw databaseError()
        }
        defer { sqlite3_finalize(stmt) }
        return try body(stmt)
    }

    private func scalar(_ sql: String) throws -> Int64 {
        try statement(sql) { stmt in
            guard sqlite3_step(stmt) == SQLITE_ROW else { throw databaseError() }
            return sqlite3_column_int64(stmt, 0)
        }
    }

    private func createTables() throws {
        try execute("""
        CREATE TABLE IF NOT EXISTS items (
            id TEXT PRIMARY KEY,
            type TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT 'blue',
            done INTEGER NOT NULL DEFAULT 0,
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            sort_order REAL NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            deleted_at INTEGER,
            pending INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_items_sort ON items (sort_order ASC, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_items_updated ON items (updated_at);
        """)
        // Recover the legacy outbox just once, before any full pull resets the cursor.
        if try scalar("SELECT COUNT(*) FROM pragma_table_info('items') WHERE name='pending'") == 0 {
            try execute("""
            ALTER TABLE items ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
            UPDATE items SET pending = 1
            WHERE updated_at > COALESCE((SELECT CAST(value AS INTEGER) FROM sync_meta WHERE key='lastSyncedAt'), 0);
            """)
        }
        try execute("CREATE INDEX IF NOT EXISTS idx_items_pending ON items(id) WHERE pending = 1")
    }

    private static let columns = "id, type, title, color, done, start_date, end_date, content, sort_order, updated_at, deleted_at"

    private func readItems(_ filter: String) throws -> [MomentumItem] {
        try statement("SELECT \(Self.columns) FROM items WHERE \(filter)") { stmt in
            var items: [MomentumItem] = []
            while true {
                switch sqlite3_step(stmt) {
                case SQLITE_ROW: items.append(readItem(stmt))
                case SQLITE_DONE: return items
                default: throw databaseError()
                }
            }
        }
    }

    func fetchActiveItems() throws -> [MomentumItem] {
        try queue.sync { try readItems("deleted_at IS NULL ORDER BY sort_order ASC, updated_at DESC") }
    }

    func fetchAllCount() throws -> Int {
        try queue.sync { Int(try scalar("SELECT COUNT(*) FROM items")) }
    }

    func syncSnapshot() throws -> (cursor: Int64, changes: [MomentumItem]) {
        try queue.sync {
            let cursor = try scalar("SELECT COALESCE((SELECT value FROM sync_meta WHERE key='lastSyncedAt'), 0)")
            return (cursor, try readItems("pending = 1"))
        }
    }

    func saveLocal(_ items: [MomentumItem]) throws {
        guard !items.isEmpty else { return }
        try queue.sync {
            try transaction { try write(items, local: true) }
        }
    }

    // All three steps must commit together. An edit made during the request has
    // a newer revision and keeps its pending flag, including a local deletion.
    @discardableResult
    func applySync(sent: [MomentumItem], received: [MomentumItem], serverTime: Int64,
                   fullPull: Bool = false) throws -> Bool {
        try queue.sync {
            try transaction {
                if !sent.isEmpty {
                    try statement("UPDATE items SET pending = 0 WHERE id = ? AND updated_at = ?") { stmt in
                        for item in sent {
                            sqlite3_reset(stmt)
                            sqlite3_bind_text(stmt, 1, item.id, -1, SQLITE_TRANSIENT)
                            sqlite3_bind_int64(stmt, 2, item.updatedAt)
                            guard sqlite3_step(stmt) == SQLITE_DONE else { throw databaseError() }
                        }
                    }
                }
                try write(received, local: false)
                // Old clients could advance their cursor past a local change.
                // Requeue only IDs the server returned with an older revision.
                // This includes tombstones that are absent from the visible list.
                var repaired = false
                if fullPull && !received.isEmpty {
                    try statement("UPDATE items SET pending = 1 WHERE id = ? AND updated_at > ? AND pending = 0") { stmt in
                        for remote in received {
                            sqlite3_reset(stmt)
                            sqlite3_bind_text(stmt, 1, remote.id, -1, SQLITE_TRANSIENT)
                            sqlite3_bind_int64(stmt, 2, remote.updatedAt)
                            guard sqlite3_step(stmt) == SQLITE_DONE else { throw databaseError() }
                            if sqlite3_changes(db) > 0 { repaired = true }
                        }
                    }
                }
                try statement("INSERT OR REPLACE INTO sync_meta(key, value) VALUES ('lastSyncedAt', ?)") { stmt in
                    sqlite3_bind_int64(stmt, 1, serverTime)
                    guard sqlite3_step(stmt) == SQLITE_DONE else { throw databaseError() }
                }
                return repaired
            }
        }
    }

    private func write(_ items: [MomentumItem], local: Bool) throws {
        guard !items.isEmpty else { return }
        let sql = """
        INSERT INTO items (\(Self.columns), pending)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            type = excluded.type, title = excluded.title, color = excluded.color, done = excluded.done,
            start_date = excluded.start_date, end_date = excluded.end_date, content = excluded.content,
            sort_order = excluded.sort_order, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
            pending = excluded.pending
        WHERE excluded.pending = 1 OR (items.pending = 0 AND excluded.updated_at >= items.updated_at)
        """
        try statement(sql) { stmt in
            for item in items {
                sqlite3_reset(stmt)
                sqlite3_bind_text(stmt, 1, item.id, -1, SQLITE_TRANSIENT)
                sqlite3_bind_text(stmt, 2, item.type.rawValue, -1, SQLITE_TRANSIENT)
                sqlite3_bind_text(stmt, 3, item.title, -1, SQLITE_TRANSIENT)
                sqlite3_bind_text(stmt, 4, item.color, -1, SQLITE_TRANSIENT)
                sqlite3_bind_int(stmt, 5, item.done ? 1 : 0)
                sqlite3_bind_text(stmt, 6, item.startDate, -1, SQLITE_TRANSIENT)
                sqlite3_bind_text(stmt, 7, item.endDate, -1, SQLITE_TRANSIENT)
                sqlite3_bind_text(stmt, 8, item.content, -1, SQLITE_TRANSIENT)
                sqlite3_bind_double(stmt, 9, item.sortOrder)
                sqlite3_bind_int64(stmt, 10, item.updatedAt)
                if let del = item.deletedAt {
                    sqlite3_bind_int64(stmt, 11, del)
                } else {
                    sqlite3_bind_null(stmt, 11)
                }
                sqlite3_bind_int(stmt, 12, local ? 1 : 0)
                guard sqlite3_step(stmt) == SQLITE_DONE else { throw databaseError() }
            }
        }
    }

    private func readItem(_ stmt: OpaquePointer?) -> MomentumItem {
        func colString(_ idx: Int32) -> String {
            guard let ptr = sqlite3_column_text(stmt, idx) else { return "" }
            return String(cString: ptr)
        }
        let deletedAt: Int64? = sqlite3_column_type(stmt, 10) == SQLITE_NULL
            ? nil
            : sqlite3_column_int64(stmt, 10)

        return MomentumItem(
            id: colString(0),
            type: ItemType(rawValue: colString(1)) ?? .task,
            title: colString(2),
            color: colString(3),
            done: sqlite3_column_int(stmt, 4) != 0,
            startDate: colString(5),
            endDate: colString(6),
            content: colString(7),
            sortOrder: sqlite3_column_double(stmt, 8),
            updatedAt: sqlite3_column_int64(stmt, 9),
            deletedAt: deletedAt
        )
    }
}
