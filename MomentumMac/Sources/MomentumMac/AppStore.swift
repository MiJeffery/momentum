import AppKit
import Foundation
import Observation
import SwiftUI

enum SyncState: Equatable {
    case localOnly
    case syncing
    case synced
    case error(String)
}

@MainActor
@Observable
final class AppStore {
    static let defaultServerURL = "https://momentum.loomaic.tech"

    var items: [MomentumItem] = []
    var viewMode: ViewMode = .month
    var language: AppLanguage {
        didSet {
            preferences.set(language.rawValue, forKey: "momentum.language")
        }
    }
    var l10n: L10n { L10n(lang: language) }
    var selectedDate: String = DateHelper.today()
    var weekStart: String = DateHelper.mondayOf(DateHelper.today())
    var selectedId: String? = nil
    var dayScope: String? = nil
    var titleFocusRequest: String?

    // Account & Sync state
    var serverURL: String
    var accountEmail: String
    var accountName: String
    var authToken: String
    var syncState: SyncState = .localOnly
    var lastSyncTime: Date? = nil
    var lastSyncMessage: String = ""

    private let db: LocalDatabase
    private let syncClient: SyncClient
    private let preferences: UserDefaults
    private var unsaved: [String: MomentumItem] = [:]
    private var scheduledPush: Task<Void, Never>?
    private var periodicSyncTask: Task<Void, Never>?
    private var isSyncInFlight = false
    private var needsFollowUpSync = false
    private var needsFullPull = true
    private var lastFullPull: Date?

    var isSignedIn: Bool {
        !authToken.isEmpty && !serverURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var accountDisplayLabel: String {
        if !accountName.isEmpty { return accountName }
        if !accountEmail.isEmpty {
            return accountEmail.components(separatedBy: "@").first ?? accountEmail
        }
        return l10n.signIn
    }

    var selectedItem: MomentumItem? {
        if let id = selectedId, let found = items.first(where: { $0.id == id }) {
            return found
        }
        return items.first
    }

    init(db: LocalDatabase = LocalDatabase(), syncClient: SyncClient = SyncClient(),
         preferences: UserDefaults = .standard) {
        self.db = db
        self.syncClient = syncClient
        self.preferences = preferences
        let savedLang = preferences.string(forKey: "momentum.language") ?? AppLanguage.system.rawValue
        self.language = AppLanguage(rawValue: savedLang) ?? .system
        let savedURL = preferences.string(forKey: "momentum.serverURL") ?? ""
        self.serverURL = savedURL.isEmpty ? Self.defaultServerURL : savedURL
        self.accountEmail = preferences.string(forKey: "momentum.accountEmail") ?? ""
        self.accountName = preferences.string(forKey: "momentum.accountName") ?? ""
        self.authToken = preferences.string(forKey: "momentum.authToken") ?? ""

        do {
            items = try db.fetchActiveItems()
            if !isSignedIn, try db.fetchAllCount() == 0 {
                try seedWelcomeItems()
            }
            selectedId = items.first?.id
        } catch {
            reportError(error)
        }
        if isSignedIn {
            Task { await syncNow() }
        }
        startPeriodicAutoSync()
    }

    // A second keystroke can arrive within the same millisecond. Each local
    // revision must have a distinct timestamp even if the clock moves back.
    private func nowMs(after previous: Int64 = 0) -> Int64 {
        max(Int64(Date().timeIntervalSince1970 * 1000), previous == .max ? previous : previous + 1)
    }

    private func reportError(_ error: Error) {
        lastSyncMessage = error.localizedDescription
        syncState = .error(lastSyncMessage)
    }

    private func persistEdits(_ changes: [MomentumItem]) {
        for item in changes { unsaved[item.id] = item }
        do {
            try flushEdits()
        } catch {
            reportError(error)
        }
        scheduleSync()
    }

    // Keep the latest in-memory drafts on a transient SQLite write failure.
    // Never replace them with a fetched snapshot before retrying the write.
    private func flushEdits() throws {
        guard !unsaved.isEmpty else { return }
        try db.saveLocal(Array(unsaved.values))
        unsaved.removeAll()
    }

    private func startPeriodicAutoSync() {
        periodicSyncTask = Task { [weak self] in
            var backgroundTicks = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled, let self else { break }
                if NSApp?.isActive == false {
                    backgroundTicks += 1
                    if backgroundTicks < 5 { continue }
                }
                backgroundTicks = 0
                if self.isSignedIn {
                    await self.syncNow(fullPull: false)
                }
            }
        }
    }

    private func seedWelcomeItems() throws {
        let today = DateHelper.today()
        let t = nowMs()
        let samples: [MomentumItem] = [
            MomentumItem(
                id: UUID().uuidString,
                type: .task,
                title: "Mac 极简客户端",
                color: TaskColor.blue.rawValue,
                done: false,
                startDate: DateHelper.addDays(today, -2),
                endDate: DateHelper.addDays(today, 3),
                content: """
                ## \(DateHelper.shortMD(DateHelper.addDays(today, -1)))
                [x] 确定极简界面与 Typora 风格编辑框
                [x] 连续无限滚动月历与跨日连条

                ## \(DateHelper.shortMD(today))
                [ ] 拖拽试试跨月平移、拉伸与自定义排序
                [ ] 点击右上角账号绑定 GitHub 自动同步
                """,
                sortOrder: 1000,
                updatedAt: t,
                deletedAt: nil
            ),
            MomentumItem(
                id: UUID().uuidString,
                type: .task,
                title: "阶段计划与复盘",
                color: TaskColor.orange.rawValue,
                done: false,
                startDate: DateHelper.addDays(today, -1),
                endDate: DateHelper.addDays(today, 1),
                content: """
                ## \(DateHelper.shortMD(today))
                [x] 梳理近期最重要的三件事
                [ ] 写下下周节奏

                把大目标拆成几天一小段，推进起来最轻松。
                """,
                sortOrder: 2000,
                updatedAt: t,
                deletedAt: nil
            ),
            MomentumItem(
                id: UUID().uuidString,
                type: .task,
                title: "周末短途出行",
                color: TaskColor.green.rawValue,
                done: false,
                startDate: DateHelper.addDays(today, 2),
                endDate: DateHelper.addDays(today, 4),
                content: "[ ] 确认路线与住宿\n[ ] 检查随身装备",
                sortOrder: 3000,
                updatedAt: t,
                deletedAt: nil
            ),
            MomentumItem(
                id: UUID().uuidString,
                type: .note,
                title: "使用笔记",
                color: TaskColor.blue.rawValue,
                done: false,
                startDate: today,
                endDate: today,
                content: """
                打开就能写，一眼能看清。

                ## 快捷键与手势
                [x] 打 ## 自动变阶段标题
                [x] 打 [] 自动变可勾选待办
                [x] 单击日历色条看整个任务，双击看当日记录
                [x] 拖色条调日期和顺序，拖左右边缘调天数
                """,
                sortOrder: 4000,
                updatedAt: t,
                deletedAt: nil
            )
        ]
        try db.saveLocal(samples)
        items = samples
    }

    // MARK: - CRUD & Custom Reordering

    @discardableResult
    func createNewItem(startDate: String? = nil, endDate: String? = nil) -> MomentumItem {
        let isNote = (viewMode == .notes && startDate == nil)
        let s = startDate ?? (viewMode == .day ? selectedDate : DateHelper.today())
        let e = endDate ?? s
        let minOrder = items.map(\.sortOrder).min() ?? 1000
        let color = TaskColor.allCases[items.count % TaskColor.allCases.count].rawValue
        let item = MomentumItem(
            id: UUID().uuidString,
            type: isNote ? .note : .task,
            title: "",
            color: color,
            done: false,
            startDate: s,
            endDate: e < s ? s : e,
            content: "",
            sortOrder: minOrder - 100,
            updatedAt: nowMs(),
            deletedAt: nil
        )
        items.insert(item, at: 0)
        selectedId = item.id
        dayScope = nil
        persistEdits([item])
        return item
    }

    func updateItem(_ id: String, mutate: (inout MomentumItem) -> Void) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        var copy = items[idx]
        mutate(&copy)
        if copy.endDate < copy.startDate {
            copy.endDate = copy.startDate
        }
        guard copy != items[idx] else { return }
        copy.updatedAt = nowMs(after: items[idx].updatedAt)
        items[idx] = copy
        persistEdits([copy])
    }

    func toggleDone(_ id: String) {
        updateItem(id) { $0.done.toggle() }
    }

    func deleteItem(_ id: String) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        var tombstone = items[idx]
        let t = nowMs(after: tombstone.updatedAt)
        tombstone.updatedAt = t
        tombstone.deletedAt = t
        persistEdits([tombstone])
        items.remove(at: idx)
        if selectedId == id {
            selectedId = items.first?.id
            dayScope = nil
        }
    }

    @discardableResult
    func reorderItem(movingId: String, targetId: String, placeAfter: Bool) -> Bool {
        guard movingId != targetId,
              let fromIdx = items.firstIndex(where: { $0.id == movingId }),
              let origTargetIdx = items.firstIndex(where: { $0.id == targetId }) else {
            return false
        }
        var moving = items.remove(at: fromIdx)
        guard let newTargetIdx = items.firstIndex(where: { $0.id == targetId }) else {
            items.insert(moving, at: min(fromIdx, items.count))
            return false
        }
        let insertAt = placeAfter ? newTargetIdx + 1 : newTargetIdx
        if insertAt == fromIdx && origTargetIdx == newTargetIdx {
            items.insert(moving, at: insertAt)
            return false
        }
        items.insert(moving, at: insertAt)

        let prevOrder: Double? = insertAt > 0 ? items[insertAt - 1].sortOrder : nil
        let nextOrder: Double? = insertAt + 1 < items.count ? items[insertAt + 1].sortOrder : nil
        let newOrder: Double
        if let p = prevOrder, let n = nextOrder {
            newOrder = (p + n) / 2.0
        } else if let p = prevOrder {
            newOrder = p + 100.0
        } else if let n = nextOrder {
            newOrder = n - 100.0
        } else {
            newOrder = 1000.0
        }

        if let p = prevOrder, let n = nextOrder, abs(n - p) < 0.0001 {
            for i in items.indices {
                items[i].sortOrder = Double((i + 1) * 1000)
                items[i].updatedAt = nowMs(after: items[i].updatedAt)
            }
            persistEdits(items)
        } else {
            moving.sortOrder = newOrder
            moving.updatedAt = nowMs(after: moving.updatedAt)
            items[insertAt] = moving
            persistEdits([moving])
        }
        return true
    }

    // MARK: - Auth (GitHub OAuth + Email/Password) & Async Auto-Sync

    func persistCredentials() {
        preferences.set(serverURL, forKey: "momentum.serverURL")
        preferences.set(accountEmail, forKey: "momentum.accountEmail")
        preferences.set(accountName, forKey: "momentum.accountName")
        preferences.set(authToken, forKey: "momentum.authToken")
    }

    func openGitHubLogin(server: String) {
        let trimmed = server.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty, let url = URL(string: "\(trimmed)/api/auth/github/start") else { return }
        serverURL = trimmed
        persistCredentials()
        NSWorkspace.shared.open(url)
    }

    func handleOAuthCallback(url: URL) {
        guard url.scheme?.lowercased() == "momentum",
              let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let query = comps.queryItems else { return }

        let dict = Dictionary(uniqueKeysWithValues: query.compactMap { item in
            item.value.map { (item.name, $0) }
        })
        guard let token = dict["token"], !token.isEmpty else { return }

        authToken = token
        accountEmail = dict["email"] ?? ""
        accountName = dict["name"] ?? dict["login"] ?? ""
        if let srv = dict["server"], !srv.isEmpty {
            serverURL = srv
        }
        persistCredentials()
        NSApplication.shared.activate(ignoringOtherApps: true)
        Task { await syncNow() }
    }

    func register(server: String, email: String, password: String) async throws {
        let res = try await syncClient.register(serverURL: server, email: email, password: password)
        serverURL = server.trimmingCharacters(in: .whitespacesAndNewlines)
        accountEmail = res.user.email
        accountName = res.user.email.components(separatedBy: "@").first ?? res.user.email
        authToken = res.token
        persistCredentials()
        await syncNow()
    }

    func login(server: String, email: String, password: String) async throws {
        let res = try await syncClient.login(serverURL: server, email: email, password: password)
        serverURL = server.trimmingCharacters(in: .whitespacesAndNewlines)
        accountEmail = res.user.email
        accountName = res.user.email.components(separatedBy: "@").first ?? res.user.email
        authToken = res.token
        persistCredentials()
        await syncNow()
    }

    func logout() {
        scheduledPush?.cancel()
        scheduledPush = nil
        needsFollowUpSync = false
        needsFullPull = true
        lastFullPull = nil
        authToken = ""
        accountEmail = ""
        accountName = ""
        lastSyncTime = nil
        persistCredentials()
        syncState = .localOnly
        lastSyncMessage = ""
    }

    // The first edit starts the timer. Further typing updates the same pending
    // rows without pushing the deadline back or cancelling an active upload.
    private func scheduleSync() {
        guard isSignedIn, scheduledPush == nil else { return }
        scheduledPush = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, let self else { return }
            self.scheduledPush = nil
            await self.syncNow(fullPull: false)
        }
    }

    func syncNow(fullPull: Bool = true) async {
        guard isSignedIn else {
            syncState = .localOnly
            return
        }
        if fullPull { needsFullPull = true }
        if isSyncInFlight {
            needsFollowUpSync = true
            return
        }

        scheduledPush?.cancel()
        scheduledPush = nil
        isSyncInFlight = true
        defer {
            isSyncInFlight = false
            if needsFollowUpSync {
                needsFollowUpSync = false
                Task { await syncNow(fullPull: false) }
            }
        }
        let currentServer = serverURL
        let currentToken = authToken
        do {
            try flushEdits()
            let snapshot = try db.syncSnapshot()
            // Mobile devices can upload edits made before the last response.
            // Overlap recent deltas and periodically reconcile longer offline gaps.
            let full = needsFullPull || Date().timeIntervalSince(lastFullPull ?? .distantPast) >= 300
            let cursor = full || snapshot.cursor < 30_000 ? 0 : snapshot.cursor - 30_000
            needsFullPull = false
            if full || !snapshot.changes.isEmpty { syncState = .syncing }
            let response = try await syncClient.sync(
                serverURL: currentServer, token: currentToken,
                lastSyncedAt: cursor, changes: snapshot.changes
            )
            guard authToken == currentToken, serverURL == currentServer else { return }
            try flushEdits()
            let repaired = try db.applySync(sent: snapshot.changes, received: response.items,
                                            serverTime: response.serverTime, fullPull: full)
            // Only a full pull can enqueue a repair. A stale response to the
            // resulting incremental push cannot start a retry loop.
            if repaired { needsFollowUpSync = true }
            if !response.items.isEmpty {
                let merged = try db.fetchActiveItems()
                if merged != items { items = merged }
                if selectedId == nil || !items.contains(where: { $0.id == selectedId }) {
                    selectedId = items.first?.id
                    dayScope = nil
                }
            }
            if full { lastFullPull = Date() }
            syncState = .synced
            lastSyncTime = Date()
            lastSyncMessage = l10n.syncedShort
        } catch {
            guard authToken == currentToken, serverURL == currentServer else { return }
            if fullPull { needsFullPull = true }
            reportError(error)
        }
    }
}
