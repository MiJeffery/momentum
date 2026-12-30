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
            UserDefaults.standard.set(language.rawValue, forKey: "momentum.language")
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

    private let db = LocalDatabase()
    private let syncClient = SyncClient()
    private var debounceTask: Task<Void, Never>?
    private var periodicSyncTask: Task<Void, Never>?
    private var isSyncInFlight = false
    private var needsFollowUpSync = false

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

    init() {
        let savedLang = UserDefaults.standard.string(forKey: "momentum.language") ?? AppLanguage.system.rawValue
        self.language = AppLanguage(rawValue: savedLang) ?? .system
        let savedURL = UserDefaults.standard.string(forKey: "momentum.serverURL") ?? ""
        self.serverURL = savedURL.isEmpty ? Self.defaultServerURL : savedURL
        self.accountEmail = UserDefaults.standard.string(forKey: "momentum.accountEmail") ?? ""
        self.accountName = UserDefaults.standard.string(forKey: "momentum.accountName") ?? ""
        self.authToken = UserDefaults.standard.string(forKey: "momentum.authToken") ?? ""

        loadFromLocalDB()
        if db.fetchAllCount() == 0 && !isSignedIn {
            seedWelcomeItems()
        }
        if selectedId == nil {
            selectedId = items.first?.id
        }
        if isSignedIn {
            syncState = .synced
            Task { await syncNow() }
        }
        startPeriodicAutoSync()
    }

    private func nowMs() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }

    private func loadFromLocalDB() {
        items = db.fetchActiveItems()
    }

    private func startPeriodicAutoSync() {
        periodicSyncTask?.cancel()
        periodicSyncTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 20_000_000_000) // every 20s silently in background
                guard !Task.isCancelled, let self else { break }
                if self.isSignedIn {
                    await self.syncNow()
                }
            }
        }
    }

    private func seedWelcomeItems() {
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
        db.upsertBatch(samples)
        loadFromLocalDB()
        selectedId = items.first?.id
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
        db.upsert(item)
        scheduleSync()
        return item
    }

    func updateItem(_ id: String, mutate: (inout MomentumItem) -> Void) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        var copy = items[idx]
        mutate(&copy)
        if copy.endDate < copy.startDate {
            copy.endDate = copy.startDate
        }
        copy.updatedAt = nowMs()
        items[idx] = copy
        db.upsert(copy)
        scheduleSync()
    }

    func toggleDone(_ id: String) {
        updateItem(id) { $0.done.toggle() }
    }

    func deleteItem(_ id: String) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        var tombstone = items[idx]
        let t = nowMs()
        tombstone.updatedAt = t
        tombstone.deletedAt = t
        db.upsert(tombstone)
        items.remove(at: idx)
        if selectedId == id {
            selectedId = items.first?.id
            dayScope = nil
        }
        scheduleSync()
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

        let t = nowMs()
        if let p = prevOrder, let n = nextOrder, abs(n - p) < 0.0001 {
            for i in items.indices {
                items[i].sortOrder = Double((i + 1) * 1000)
                items[i].updatedAt = t
            }
            db.upsertBatch(items)
        } else {
            moving.sortOrder = newOrder
            moving.updatedAt = t
            items[insertAt] = moving
            db.upsert(moving)
        }
        scheduleSync()
        return true
    }

    // MARK: - Auth (GitHub OAuth + Email/Password) & Async Auto-Sync

    func persistCredentials() {
        UserDefaults.standard.set(serverURL, forKey: "momentum.serverURL")
        UserDefaults.standard.set(accountEmail, forKey: "momentum.accountEmail")
        UserDefaults.standard.set(accountName, forKey: "momentum.accountName")
        UserDefaults.standard.set(authToken, forKey: "momentum.authToken")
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
        db.setMeta("lastSyncedAt", value: "0")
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
        db.setMeta("lastSyncedAt", value: "0")
        await syncNow()
    }

    func login(server: String, email: String, password: String) async throws {
        let res = try await syncClient.login(serverURL: server, email: email, password: password)
        serverURL = server.trimmingCharacters(in: .whitespacesAndNewlines)
        accountEmail = res.user.email
        accountName = res.user.email.components(separatedBy: "@").first ?? res.user.email
        authToken = res.token
        persistCredentials()
        db.setMeta("lastSyncedAt", value: "0")
        await syncNow()
    }

    func logout() {
        authToken = ""
        accountEmail = ""
        accountName = ""
        lastSyncTime = nil
        persistCredentials()
        syncState = .localOnly
        lastSyncMessage = ""
    }

    func scheduleSync() {
        guard isSignedIn else { return }
        debounceTask?.cancel()
        debounceTask = Task {
            try? await Task.sleep(nanoseconds: 800_000_000) // 0.8s debounced async push
            guard !Task.isCancelled else { return }
            await syncNow()
        }
    }

    func syncNow() async {
        guard isSignedIn else {
            syncState = .localOnly
            return
        }
        if isSyncInFlight {
            needsFollowUpSync = true
            return
        }
        isSyncInFlight = true
        syncState = .syncing

        let lastSynced = Int64(db.getMeta("lastSyncedAt") ?? "0") ?? 0
        let localChanges = db.fetchChangedItems(since: lastSynced)
        let currentServer = serverURL
        let currentToken = authToken

        do {
            let res = try await syncClient.sync(
                serverURL: currentServer,
                token: currentToken,
                lastSyncedAt: lastSynced,
                changes: localChanges
            )
            if !res.items.isEmpty {
                db.upsertBatch(res.items, lwwOnly: true)
            }
            let maxItemTs = res.items.map(\.updatedAt).max() ?? 0
            let nextWatermark = max(lastSynced, max(res.serverTime, maxItemTs))
            db.setMeta("lastSyncedAt", value: String(nextWatermark))

            let merged = db.fetchActiveItems()
            if merged != items {
                items = merged
            }
            if selectedId == nil || !items.contains(where: { $0.id == selectedId }) {
                selectedId = items.first?.id
            }
            syncState = .synced
            lastSyncTime = Date()
            lastSyncMessage = "已同步"
        } catch let err as SyncError {
            syncState = .error(err.localizedDescription)
            lastSyncMessage = err.localizedDescription
        } catch {
            syncState = .error(error.localizedDescription)
            lastSyncMessage = error.localizedDescription
        }

        isSyncInFlight = false
        if needsFollowUpSync {
            needsFollowUpSync = false
            Task { await syncNow() }
        }
    }
}
