import Foundation

enum AppLanguage: String, CaseIterable, Identifiable, Sendable {
    case system
    case zhHans
    case en

    var id: String { rawValue }

    var isChinese: Bool {
        switch self {
        case .zhHans: return true
        case .en: return false
        case .system:
            let preferred = Locale.preferredLanguages.first?.lowercased() ?? "zh"
            return preferred.hasPrefix("zh")
        }
    }

    var locale: Locale {
        isChinese ? Locale(identifier: "zh_CN") : Locale(identifier: "en_US")
    }

    func displayName(in current: AppLanguage) -> String {
        switch self {
        case .system: return current.isChinese ? "跟随系统" : "System"
        case .zhHans: return "中文"
        case .en: return "English"
        }
    }
}

struct L10n {
    let lang: AppLanguage
    var zh: Bool { lang.isChinese }

    // View Modes
    func viewModeTitle(_ mode: ViewMode) -> String {
        switch mode {
        case .day:   return zh ? "日" : "Day"
        case .week:  return zh ? "周" : "Week"
        case .month: return zh ? "月" : "Month"
        case .notes: return zh ? "笔记" : "Notes"
        }
    }

    // Common & Navigation
    var todayShort: String { zh ? "今" : "Today" }
    var notesHeader: String { zh ? "笔记" : "Notes" }
    var untitled: String { zh ? "无标题" : "Untitled" }
    var titlePlaceholder: String { zh ? "标题" : "Title" }
    var editorPlaceholder: String {
        zh ? "写点什么…（支持 ## 阶段、[] 待办、---）"
           : "Write anything… (## heading, [] todo, ---)"
    }
    var newItem: String { zh ? "新建" : "New" }
    var syncNow: String { zh ? "立即同步" : "Sync Now" }
    var deleteItem: String { zh ? "删除当前条目" : "Delete Item" }
    var deleteShort: String { zh ? "删除" : "Delete" }
    var viewMenu: String { zh ? "视图" : "View" }
    var backToFullTask: String { zh ? "回到整个任务" : "Back to full task" }

    // Weekdays (Mon..Sun)
    var weekdaysMonStart: [String] {
        zh ? ["一", "二", "三", "四", "五", "六", "日"]
           : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    }

    func weekdayLabel(for dateStr: String) -> String {
        if zh {
            return "周\(DateHelper.weekdayShort(dateStr))"
        }
        let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        let cal = Calendar(identifier: .gregorian)
        let w = cal.component(.weekday, from: DateHelper.parse(dateStr))
        return names[(w - 1) % 7]
    }

    func weekdayHeaderShort(for dateStr: String) -> String {
        if zh {
            return DateHelper.weekdayShort(dateStr)
        }
        return weekdayLabel(for: dateStr)
    }

    func ymLabel(for dateStr: String) -> String {
        let y = DateHelper.yearNumber(dateStr)
        let m = DateHelper.monthNumber(dateStr)
        if zh {
            return "\(y)年\(m)月"
        }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        let mName = months[max(0, min(11, m - 1))]
        return "\(mName) \(y)"
    }

    func dayHeader(for dateStr: String) -> String {
        let m = DateHelper.monthNumber(dateStr)
        let d = DateHelper.dayNumber(dateStr)
        if zh {
            return "\(m)月\(d)日"
        }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        let mName = months[max(0, min(11, m - 1))]
        return "\(mName) \(d)"
    }

    func firstOfMonthBadge(for dateStr: String) -> String {
        let m = DateHelper.monthNumber(dateStr)
        if zh {
            return "\(m)月1日"
        }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        let mName = months[max(0, min(11, m - 1))]
        return "\(mName) 1"
    }

    // Account & Sync
    var signIn: String { zh ? "登录" : "Sign In" }
    var register: String { zh ? "注册" : "Sign Up" }
    var accountAndSync: String { zh ? "账号与同步" : "Account & Sync" }
    var signInWithGitHub: String { zh ? "使用 GitHub 登录" : "Continue with GitHub" }
    var orEmailAuth: String { zh ? "或使用邮箱密码登录" : "Or use email & password" }
    var serverLabel: String { zh ? "服务" : "Server" }
    var cloudAddressLabel: String { zh ? "云端地址" : "Endpoint" }
    var autoSyncLabel: String { zh ? "自动同步" : "Auto Sync" }
    var autoSyncValue: String { zh ? "编辑时每秒上传，前台每 4 秒检查" : "1s while editing · 4s while active" }
    var lastSyncedLabel: String { zh ? "最近同步" : "Last Synced" }
    var languageLabel: String { zh ? "语言" : "Language" }
    var emailPlaceholder: String { zh ? "邮箱" : "Email" }
    var passwordPlaceholder: String { zh ? "密码（至少 6 位）" : "Password (6+ chars)" }
    var registerAndSync: String { zh ? "注册并开启同步" : "Sign Up & Sync" }
    var loginAndSync: String { zh ? "登录并开启同步" : "Sign In & Sync" }
    var signOut: String { zh ? "退出登录" : "Sign Out" }
    var copyToken: String { zh ? "复制 Token" : "Copy Token" }
    var tokenCopied: String { zh ? "已复制" : "Copied" }
    var syncedShort: String { zh ? "已同步" : "Synced" }
    var syncingShort: String { zh ? "同步中…" : "Syncing…" }
    var syncErrorShort: String { zh ? "同步异常" : "Sync Error" }
    var notSignedInShort: String { zh ? "未登录" : "Offline" }
    var clickToSignInTooltip: String { zh ? "点击登录 GitHub 或账号开启云同步" : "Sign in with GitHub or email to sync" }
}
