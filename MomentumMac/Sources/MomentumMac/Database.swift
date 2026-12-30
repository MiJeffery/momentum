import Foundation
import SQLite3

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class LocalDatabase {
    private var db: OpaquePointer?
    private let queue = DispatchQueue(label: "momentum.sqlite.queue")

    init() {
        openDatabase()
        createTables()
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

    private func openDatabase() {
        let path = Self.databaseURL().path
        if sqlite3_open(path, &db) != SQLITE_OK {
            print("SQLite open failed: \(String(cString: sqlite3_errmsg(db)))")
        }
        sqlite3_exec(db, "PRAGMA journal_mode=WAL;", nil, nil, nil)
    }

    private func createTables() {
        let sql = """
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
            deleted_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_items_sort ON items (sort_order ASC, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_items_updated ON items (updated_at);
        """
        sqlite3_exec(db, sql, nil, nil, nil)
    }

    func fetchActiveItems() -> [MomentumItem] {
        queue.sync {
            var items: [MomentumItem] = []
            let sql = """
            SELECT id, type, title, color, done, start_date, end_date, content, sort_order, updated_at, deleted_at
            FROM items
            WHERE deleted_at IS NULL
            ORDER BY sort_order ASC, updated_at DESC
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return items }
            defer { sqlite3_finalize(stmt) }
            while sqlite3_step(stmt) == SQLITE_ROW {
                items.append(readItem(stmt))
            }
            return items
        }
    }

    func fetchAllCount() -> Int {
        queue.sync {
            let sql = "SELECT COUNT(*) FROM items"
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return 0 }
            defer { sqlite3_finalize(stmt) }
            if sqlite3_step(stmt) == SQLITE_ROW {
                return Int(sqlite3_column_int(stmt, 0))
            }
            return 0
        }
    }

    func fetchChangedItems(since timestamp: Int64) -> [MomentumItem] {
        queue.sync {
            var items: [MomentumItem] = []
            let sql = """
            SELECT id, type, title, color, done, start_date, end_date, content, sort_order, updated_at, deleted_at
            FROM items
            WHERE updated_at > ?
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return items }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_int64(stmt, 1, timestamp)
            while sqlite3_step(stmt) == SQLITE_ROW {
                items.append(readItem(stmt))
            }
            return items
        }
    }

    func upsert(_ item: MomentumItem) {
        upsertBatch([item])
    }

    func upsertBatch(_ items: [MomentumItem], lwwOnly: Bool = false) {
        guard !items.isEmpty else { return }
        queue.sync {
            sqlite3_exec(db, "BEGIN TRANSACTION;", nil, nil, nil)
            let sql = lwwOnly ? """
            INSERT INTO items (id, type, title, color, done, start_date, end_date, content, sort_order, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                type = excluded.type,
                title = excluded.title,
                color = excluded.color,
                done = excluded.done,
                start_date = excluded.start_date,
                end_date = excluded.end_date,
                content = excluded.content,
                sort_order = excluded.sort_order,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            WHERE excluded.updated_at >= items.updated_at
            """ : """
            INSERT OR REPLACE INTO items (id, type, title, color, done, start_date, end_date, content, sort_order, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """

            var stmt: OpaquePointer?
            if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK {
                for item in items {
                    sqlite3_reset(stmt)
                    sqlite3_clear_bindings(stmt)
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
                    sqlite3_step(stmt)
                }
                sqlite3_finalize(stmt)
            }
            sqlite3_exec(db, "COMMIT;", nil, nil, nil)
        }
    }

    func getMeta(_ key: String) -> String? {
        queue.sync {
            let sql = "SELECT value FROM sync_meta WHERE key = ?"
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return nil }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_text(stmt, 1, key, -1, SQLITE_TRANSIENT)
            if sqlite3_step(stmt) == SQLITE_ROW, let cStr = sqlite3_column_text(stmt, 0) {
                return String(cString: cStr)
            }
            return nil
        }
    }

    func setMeta(_ key: String, value: String) {
        queue.sync {
            let sql = "INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)"
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_text(stmt, 1, key, -1, SQLITE_TRANSIENT)
            sqlite3_bind_text(stmt, 2, value, -1, SQLITE_TRANSIENT)
            sqlite3_step(stmt)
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
