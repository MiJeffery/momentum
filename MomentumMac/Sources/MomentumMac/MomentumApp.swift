import AppKit
import SwiftUI

@main
struct MomentumApp: App {
    @State private var store = AppStore()

    init() {
        NSApplication.shared.setActivationPolicy(.regular)
        DispatchQueue.main.async {
            NSApplication.shared.activate(ignoringOtherApps: true)
        }
    }

    var body: some Scene {
        WindowGroup {
            ContentView(store: store)
                .frame(minWidth: 820, minHeight: 560)
                .onOpenURL { url in
                    store.handleOAuthCallback(url: url)
                }
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
                    if store.isSignedIn {
                        Task { await store.syncNow() }
                    }
                }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1120, height: 740)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button(store.l10n.newItem) {
                    _ = store.createNewItem()
                }
                .keyboardShortcut("n", modifiers: .command)

                Button(store.l10n.syncNow) {
                    Task { await store.syncNow() }
                }
                .keyboardShortcut("r", modifiers: .command)

                Divider()

                Button(store.l10n.deleteItem) {
                    if let id = store.selectedId {
                        store.deleteItem(id)
                    }
                }
                .keyboardShortcut(.delete, modifiers: .command)
            }

            CommandMenu(store.l10n.viewMenu) {
                Button(store.l10n.viewModeTitle(.day)) { store.viewMode = .day }.keyboardShortcut("1", modifiers: .command)
                Button(store.l10n.viewModeTitle(.week)) { store.viewMode = .week }.keyboardShortcut("2", modifiers: .command)
                Button(store.l10n.viewModeTitle(.month)) { store.viewMode = .month }.keyboardShortcut("3", modifiers: .command)
                Button(store.l10n.viewModeTitle(.notes)) { store.viewMode = .notes }.keyboardShortcut("4", modifiers: .command)
            }
        }
    }
}

struct ContentView: View {
    @Bindable var store: AppStore
    @State private var showSyncPopover = false

    var body: some View {
        VStack(spacing: 0) {
            // Minimal Native Top Bar with Full-Box Hit Targets
            HStack(spacing: 12) {
                Spacer().frame(width: 68)

                // Segmented View Switcher: 日 | 周 | 月 | 笔记
                HStack(spacing: 2) {
                    ForEach(ViewMode.allCases) { mode in
                        let active = store.viewMode == mode
                        Button {
                            withAnimation(.spring(response: 0.24, dampingFraction: 0.92)) {
                                store.viewMode = mode
                            }
                        } label: {
                            Text(store.l10n.viewModeTitle(mode))
                                .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                                .foregroundStyle(active ? Color.primary : Color.secondary)
                                .frame(minWidth: 44, minHeight: 26)
                                .padding(.horizontal, 8)
                                .background(
                                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                                        .fill(active ? Color(nsColor: .controlBackgroundColor) : Color.clear)
                                        .shadow(color: active ? Color.black.opacity(0.06) : .clear, radius: 1.5, y: 0.5)
                                )
                                .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(2)
                .background(
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .fill(Color.primary.opacity(0.055))
                )

                Spacer()

                // Account & Auto-Sync Management Pill
                Button {
                    showSyncPopover.toggle()
                } label: {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(syncDotColor)
                            .frame(width: 7, height: 7)
                        Text(store.isSignedIn ? store.accountDisplayLabel : store.l10n.signIn)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(store.isSignedIn ? Color.primary : Color.secondary)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(
                        Capsule()
                            .fill(Color.primary.opacity(0.05))
                    )
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .help(syncTooltip)
                .popover(isPresented: $showSyncPopover, arrowEdge: .bottom) {
                    SyncPopoverView(store: store)
                }

                // Single Clean "+" Button
                Button {
                    _ = store.createNewItem()
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 28, height: 26)
                        .background(
                            RoundedRectangle(cornerRadius: 7, style: .continuous)
                                .fill(Color.accentColor)
                        )
                        .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                }
                .buttonStyle(.plain)
                .help("\(store.l10n.newItem) (⌘N)")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(.ultraThinMaterial)
            .overlay(alignment: .bottom) { Divider() }

            if store.viewMode == .notes {
                NotesSplitView(store: store)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                HSplitView {
                    calendarPane
                        .frame(minWidth: 420, idealWidth: 640, maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color(nsColor: .windowBackgroundColor))

                    TyporaEditorView(store: store)
                        .frame(minWidth: 340, idealWidth: 440, maxWidth: 640, maxHeight: .infinity)
                }
            }
        }
        .ignoresSafeArea(.container, edges: .top)
    }

    @ViewBuilder
    private var calendarPane: some View {
        switch store.viewMode {
        case .day:
            DayListView(store: store)
        case .week:
            WeekCalendarView(store: store)
        case .month:
            MonthStreamView(store: store)
        case .notes:
            EmptyView()
        }
    }

    private var syncDotColor: Color {
        switch store.syncState {
        case .synced: return .green
        case .syncing: return .orange
        case .error: return .red
        case .localOnly: return .secondary.opacity(0.45)
        }
    }

    private var syncTooltip: String {
        switch store.syncState {
        case .synced: return "\(store.l10n.syncedShort) (\(store.accountEmail.isEmpty ? store.accountDisplayLabel : store.accountEmail))"
        case .syncing: return store.l10n.syncingShort
        case .error(let msg): return "\(store.l10n.syncErrorShort): \(msg)"
        case .localOnly: return store.l10n.clickToSignInTooltip
        }
    }
}

private struct NotesSplitView: NSViewControllerRepresentable {
    let store: AppStore

    func makeNSViewController(context: Context) -> NSSplitViewController {
        let listHost = NSHostingController(rootView: NotesListView(store: store)
            .background(Color(nsColor: .windowBackgroundColor)))
        let editorHost = NSHostingController(rootView: TyporaEditorView(store: store))
        // Let the split items size the panes independently of note titles and editor content.
        listHost.sizingOptions = []
        editorHost.sizingOptions = []
        listHost.view.frame.size.width = 232

        let list = NSSplitViewItem(viewController: listHost)
        list.minimumThickness = 172
        list.maximumThickness = 340
        list.holdingPriority = .init(260) // Keep the list steady when resizing the window.
        let editor = NSSplitViewItem(viewController: editorHost)
        editor.minimumThickness = 440

        let controller = NSSplitViewController()
        controller.splitViewItems = [list, editor]
        controller.splitView.autosaveName = "Momentum.NotesSplit"
        return controller
    }

    // Both hosted views observe the same AppStore directly.
    func updateNSViewController(_ controller: NSSplitViewController, context: Context) {}
}
