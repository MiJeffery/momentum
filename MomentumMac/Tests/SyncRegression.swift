// Run with bash MomentumMac/scripts/test-sync.sh. No app launch or real account required.
import Foundation
import SQLite3

private struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

private func check(_ condition: Bool, _ message: String) throws {
    if !condition { throw Failure(message) }
}

private func task(_ id: String, _ timestamp: Int64, _ text: String = "") -> MomentumItem {
    MomentumItem(id: id, type: .task, title: "", color: "blue", done: false,
                 startDate: "2026-03-01", endDate: "2026-03-01", content: text, sortOrder: 5,
                 updatedAt: timestamp, deletedAt: nil)
}

private func createLegacyDatabase(_ path: String) throws {
    var handle: OpaquePointer?
    defer { sqlite3_close(handle) }
    try check(sqlite3_open(path, &handle) == SQLITE_OK, "Cannot open temporary SQLite database")
    let sql = """
        CREATE TABLE items (id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT 'blue', done INTEGER NOT NULL DEFAULT 0, start_date TEXT NOT NULL,
        end_date TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', sort_order REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL, deleted_at INTEGER);
        CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO sync_meta VALUES ('lastSyncedAt','100');
        INSERT INTO items (id,type,start_date,end_date,updated_at,deleted_at) VALUES
        ('old','task','2026-03-01','2026-03-01',100,NULL),
        ('new','task','2026-03-01','2026-03-01',101,NULL),
        ('gone','task','2026-03-01','2026-03-01',102,102);
        """
    try check(sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK, "Cannot seed legacy schema")
}

private func testPersistence(path: String) throws {
    try createLegacyDatabase(path)
    let edit = task("new", 103, "draft")
    do {
        let db = LocalDatabase(path: path)
        let initial = try db.syncSnapshot()
        try check(initial.cursor == 100 && Set(initial.changes.map(\.id)) == ["new", "gone"],
                  "Migration should retain unsent changes without replaying synced history")
        try db.saveLocal([edit])
        try db.applySync(sent: initial.changes, received: initial.changes, serverTime: 800_000)
        let second = try db.syncSnapshot()
        try check(second.cursor == 800_000 && second.changes == [edit], "Late ack cleared a newer revision")
        try check(db.fetchActiveItems().count == 2, "Deleted items should be hidden")

        // SQLite converts NaN to NULL, violating the sort_order constraint during the merge.
        var invalid = task("bad", 110)
        invalid.sortOrder = .nan
        let failed = Result { try db.applySync(sent: second.changes, received: [invalid], serverTime: 900_000) }
        if case .success = failed { throw Failure("Corrupt response unexpectedly committed") }
        let after = try db.syncSnapshot()
        try check(after.changes == [edit] && after.cursor == second.cursor, "Ack and cursor should roll back together")
    }

    let db = LocalDatabase(path: path)
    let snapshot = try db.syncSnapshot()
    try check(snapshot.changes == [edit], "New revision should stay pending after restart")
    try db.applySync(sent: snapshot.changes, received: [task("new", 99, "old")], serverTime: 801_000)
    try check(db.fetchActiveItems().contains(edit), "An older remote edit overwrote the local draft")
    let phone = task("new", 112, "phone")
    try db.applySync(sent: [], received: [phone], serverTime: 802_000)
    try check(db.fetchActiveItems().contains(phone), "A newer remote edit was ignored")
    try check(db.syncSnapshot().changes.isEmpty, "Pulled edits should not be echoed")

    var tombstone = task("new", 113)
    tombstone.deletedAt = 113
    try db.saveLocal([tombstone])
    try db.applySync(sent: [], received: [phone], serverTime: 803_000)
    try check(db.fetchActiveItems().count == 1, "Stale response resurrected a deleted task")
    try check(db.syncSnapshot().changes == [tombstone], "Missing pending deletion")
    try db.applySync(sent: [tombstone], received: [], serverTime: 804_000)
    let marked = try db.applySync(sent: [], received: [phone], serverTime: 805_000, fullPull: true)
    let repaired = try db.syncSnapshot()
    try check(marked && repaired.changes == [tombstone], "Full pull missed a lost deletion")
    let repeated = try db.applySync(sent: repaired.changes, received: [phone], serverTime: 806_000)
    try check(!repeated, "Stale incremental response caused a repair loop")
    try check(db.syncSnapshot().changes.isEmpty, "Incremental response requeued an acknowledged deletion")
    print("PASS migration, rollback, restart, conflict resolution and deletion repair")
}

private final class TestPreferences: UserDefaults {
    override func string(forKey key: String) -> String? {
        ["momentum.authToken": "mock", "momentum.serverURL": "https://mock.invalid", "momentum.language": "en"][key]
    }
    override func set(_ value: Any?, forKey key: String) {}
}

// Act as a second device, with a server clock ahead of the local editing clock.
private actor Server {
    var requests: [SyncRequestBody] = []
    var items: [String: MomentumItem] = [:]
    private var pause = false
    private var fail = false
    private var delayed: CheckedContinuation<Void, Never>?
    var isDelayed: Bool { delayed != nil }
    func holdNext() { pause = true }
    func resume() { delayed?.resume(); delayed = nil }
    func failNext() { fail = true }
    func add(_ item: MomentumItem) { items[item.id] = item }

    func reply(_ packet: SyncRequestBody) async throws -> (Int, Data) {
        requests.append(packet)
        if fail {
            fail = false
            return (503, Data("{}".utf8))
        }
        if pause {
            pause = false
            await withCheckedContinuation { delayed = $0 }
        }
        for edit in packet.changes where edit.updatedAt >= (items[edit.id]?.updatedAt ?? 0) {
            items[edit.id] = edit
        }
        let result = SyncResponseBody(serverTime: Int64(Date().timeIntervalSince1970 * 1000) + 8_000,
                                      items: items.values.filter { $0.updatedAt > packet.lastSyncedAt })
        return (200, try JSONEncoder().encode(result))
    }
}

private final class MockHTTP: URLProtocol, @unchecked Sendable {
    static let server = Server()
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard request.url?.absoluteString == "https://mock.invalid/api/sync", let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buf = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buf, maxLength: buf.count)
                if count <= 0 { break }
                body.append(contentsOf: buf.prefix(count))
            }
        }
        Task {
            do {
                let packet = try JSONDecoder().decode(SyncRequestBody.self, from: body)
                let (status, data) = try await Self.server.reply(packet)
                let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
                client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                client?.urlProtocol(self, didLoad: data)
                client?.urlProtocolDidFinishLoading(self)
            } catch {
                client?.urlProtocol(self, didFailWithError: error)
            }
        }
    }
    override func stopLoading() {}
}

@MainActor private func waitUntil(_ reason: String, _ condition: () async throws -> Bool) async throws {
    for _ in 1...200 {
        if try await condition() { return }
        try await Task.sleep(for: .milliseconds(50))
    }
    throw Failure("Timed out waiting for \(reason)")
}

@MainActor private func testClient() async throws {
    let db = LocalDatabase(path: ":memory:")
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [MockHTTP.self]
    let client = SyncClient(configuration: configuration)
    let preferences = TestPreferences(suiteName: UUID().uuidString)!
    let store = AppStore(db: db, syncClient: client, preferences: preferences)
    let server = MockHTTP.server
    try await waitUntil("initial full pull") { store.lastSyncTime != nil }
    try check(await server.requests.first?.lastSyncedAt == 0, "Startup skipped reconciliation")

    await server.holdNext()
    let item = store.createNewItem()
    try await waitUntil("automatic blank task upload") { await server.isDelayed }
    let blank = await server.requests.last?.changes.first
    try check(blank == item && item.title.isEmpty && item.content.isEmpty, "Missing blank task")
    store.updateItem(item.id) { $0.content = "first edit" }
    await server.resume()
    try await waitUntil("delayed response") { store.syncState == .synced }
    try check(store.selectedItem?.content == "first edit", "Late response replaced visible draft")
    try check(db.syncSnapshot().changes.first?.content == "first edit", "Late ack dropped a newer edit")

    for i in 0..<26 {
        store.updateItem(item.id) { $0.content = "body-\(i)" }
        try await Task.sleep(for: .milliseconds(100))
    }
    let partial = await server.requests.flatMap(\.changes).filter { $0.content.hasPrefix("body-") }
    try check(partial.count >= 2, "Typing continuously postponed all uploads")
    try await waitUntil("final keystroke") { try db.syncSnapshot().changes.isEmpty }
    try check(await server.items[item.id]?.content == "body-25", "Missing the end of the draft")

    let phone = task(item.id, Int64(Date().timeIntervalSince1970 * 1000) + 5000, "phone")
    await server.add(phone)
    try await waitUntil("foreground poll") { store.selectedItem?.content == "phone" }
    try check(await server.requests.last!.lastSyncedAt > 0, "Automatic checks should use the delta cursor")

    store.updateItem(item.id) { $0.title = "a" }
    let firstEdit = store.selectedItem!.updatedAt
    store.updateItem(item.id) { $0.title = "ab" }
    try check(store.selectedItem!.updatedAt > firstEdit && firstEdit > phone.updatedAt, "Non-monotone revisions")
    await server.failNext()
    await store.syncNow()
    try check(db.syncSnapshot().changes.first?.title == "ab", "HTTP error lost pending edit")
    await store.syncNow()
    try check(db.syncSnapshot().changes.isEmpty, "Retry failed")
    try check(await server.requests.last!.lastSyncedAt == 0, "Manual sync should perform a full pull")

    var tombstone = task("stale", 102)
    tombstone.deletedAt = 102
    try db.applySync(sent: [], received: [tombstone], serverTime: 500_000)
    await server.add(task("stale", 100))
    await server.add(task("offline", 2000, "delayed phone change"))
    await store.syncNow()
    try await waitUntil("tombstone repair") { await server.items["stale"]?.deletedAt == 102 }
    try check(store.items.contains { $0.id == "offline" }, "Full pull missed an offline phone edit")
    try check(await server.requests.last?.changes == [tombstone], "Unexpected history replay")
    print("PASS blank and partial uploads, delayed response, live phone pull, HTTP retry and full reconciliation")
}

@main private struct SyncRegression {
    @MainActor static func main() async {
        do {
            guard CommandLine.arguments.count == 2 else { throw Failure("Missing temporary test directory") }
            let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
            let dbURL = folder.appendingPathComponent(UUID().uuidString + ".sqlite")
            try testPersistence(path: dbURL.path)
            try await testClient()
        } catch {
            print("FAIL: \(error)")
            exit(1)
        }
    }
}
