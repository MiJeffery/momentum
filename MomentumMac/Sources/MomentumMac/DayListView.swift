import SwiftUI

private struct ListRowFrameKey: PreferenceKey {
    nonisolated(unsafe) static var defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue(), uniquingKeysWith: { $1 })
    }
}

struct DayListView: View {
    @Bindable var store: AppStore

    @State private var rowFrames: [String: CGRect] = [:]
    @State private var draggingId: String? = nil
    @State private var lastClickId: String? = nil
    @State private var lastClickTime: Date = .distantPast

    private let today = DateHelper.today()

    private var activeTasks: [MomentumItem] {
        store.items.filter { $0.isActive(on: store.selectedDate) && !$0.done }
    }

    private var doneTasks: [MomentumItem] {
        store.items.filter { $0.isActive(on: store.selectedDate) && $0.done }
    }

    var body: some View {
        VStack(spacing: 0) {
            // Header
            HStack(alignment: .firstTextBaseline) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(store.l10n.dayHeader(for: store.selectedDate))
                        .font(.system(size: 22, weight: .semibold))
                        .tracking(-0.4)
                    Text(store.l10n.weekdayLabel(for: store.selectedDate))
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary)
                }

                Spacer()

                HStack(spacing: 4) {
                    Button("‹") { store.selectedDate = DateHelper.addDays(store.selectedDate, -1) }
                        .buttonStyle(QuietNavButtonStyle())
                    Button(store.l10n.todayShort) { store.selectedDate = today }
                        .buttonStyle(QuietNavButtonStyle(accent: store.selectedDate == today))
                    Button("›") { store.selectedDate = DateHelper.addDays(store.selectedDate, 1) }
                        .buttonStyle(QuietNavButtonStyle())
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 16)
            .padding(.bottom, 14)

            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 2) {
                    ForEach(activeTasks) { item in
                        dayRow(item)
                    }

                    if !doneTasks.isEmpty {
                        Divider()
                            .padding(.vertical, 10)
                            .padding(.horizontal, 8)

                        ForEach(doneTasks) { item in
                            dayRow(item)
                                .opacity(0.6)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 24)
            }
            .coordinateSpace(name: "dayListSpace")
            .onPreferenceChange(ListRowFrameKey.self) { rowFrames = $0 }
        }
    }

    private func dayRow(_ item: MomentumItem) -> some View {
        let isSelected = store.selectedId == item.id
        let isDragging = draggingId == item.id
        let stats = MarkdownHelper.checkStats(item.content)
        let multiDay = item.startDate != item.endDate
        let color = item.taskColor.swiftUIColor

        return HStack(spacing: 10) {
            Button {
                withAnimation(.spring(response: 0.28, dampingFraction: 0.85)) {
                    store.toggleDone(item.id)
                }
            } label: {
                ZStack {
                    Circle()
                        .stroke(item.done ? color : Color.secondary.opacity(0.45), lineWidth: 1.7)
                        .frame(width: 18, height: 18)
                    if item.done {
                        Circle().fill(color).frame(width: 18, height: 18)
                        Image(systemName: "checkmark")
                            .font(.system(size: 9.5, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
            }
            .buttonStyle(.plain)

            Circle()
                .fill(color)
                .frame(width: 6, height: 6)

            VStack(alignment: .leading, spacing: 2) {
                Text(item.title.isEmpty ? store.l10n.untitled : item.title)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(item.done ? .secondary : .primary)
                    .strikethrough(item.done)
                    .lineLimit(1)

                if multiDay {
                    Text("\(DateHelper.shortMD(item.startDate))–\(DateHelper.shortMD(item.endDate))")
                        .font(.system(size: 11.5))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
            }

            Spacer(minLength: 8)

            if stats.total > 0 {
                Text("\(stats.done)/\(stats.total)")
                    .font(.system(size: 11.5))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(isDragging || isSelected ? Color(nsColor: .controlBackgroundColor) : Color.clear)
                .shadow(color: isDragging ? Color.black.opacity(0.12) : (isSelected ? Color.black.opacity(0.05) : .clear),
                        radius: isDragging ? 8 : 2, y: isDragging ? 3 : 1)
        )
        .scaleEffect(isDragging ? 1.015 : 1.0)
        .zIndex(isDragging ? 20 : 1)
        .background(
            GeometryReader { geo in
                Color.clear.preference(key: ListRowFrameKey.self, value: [item.id: geo.frame(in: .named("dayListSpace"))])
            }
        )
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0, coordinateSpace: .named("dayListSpace"))
                .onChanged { value in
                    if draggingId == nil && hypot(value.translation.width, value.translation.height) >= 5 {
                        draggingId = item.id
                    }
                    if draggingId == item.id {
                        reorderByPointerY(movingId: item.id, y: value.location.y)
                    }
                }
                .onEnded { _ in
                    if draggingId != nil {
                        draggingId = nil
                    } else {
                        let now = Date()
                        let isDouble = (lastClickId == item.id) && now.timeIntervalSince(lastClickTime) < 0.34
                        lastClickId = item.id
                        lastClickTime = now
                        store.selectedId = item.id
                        store.dayScope = isDouble ? store.selectedDate : nil
                    }
                }
        )
        .animation(.spring(response: 0.25, dampingFraction: 0.9), value: isDragging)
    }

    private func reorderByPointerY(movingId: String, y: CGFloat) {
        for (sibId, rect) in rowFrames where sibId != movingId {
            if y >= rect.minY && y <= rect.maxY {
                let placeAfter = y > rect.midY
                guard let curIdx = store.items.firstIndex(where: { $0.id == movingId }),
                      let sibIdx = store.items.firstIndex(where: { $0.id == sibId }) else { continue }
                if (placeAfter && curIdx < sibIdx) || (!placeAfter && curIdx > sibIdx) {
                    withAnimation(.spring(response: 0.24, dampingFraction: 0.95)) {
                        _ = store.reorderItem(movingId: movingId, targetId: sibId, placeAfter: placeAfter)
                    }
                }
                break
            }
        }
    }
}

struct NotesListView: View {
    @Bindable var store: AppStore

    @State private var rowFrames: [String: CGRect] = [:]
    @State private var draggingId: String? = nil

    private var notes: [MomentumItem] {
        store.items.filter { $0.type == .note }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(store.l10n.notesHeader)
                    .font(.system(size: 22, weight: .semibold))
                    .tracking(-0.4)
                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.top, 16)
            .padding(.bottom, 14)

            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 2) {
                    ForEach(notes) { note in
                        let isSelected = store.selectedId == note.id
                        let isDragging = draggingId == note.id
                        let title = note.title.isEmpty ? store.l10n.untitled : note.title
                        HStack(spacing: 8) {
                            Text(title)
                                .font(.system(size: 13.5, weight: .medium))
                                .lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .help(title)
                            Text(DateHelper.shortMD(note.startDate))
                                .font(.system(size: 11.5))
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                                .fixedSize()
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 10)
                        .background(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(isDragging || isSelected ? Color(nsColor: .controlBackgroundColor) : Color.clear)
                                .shadow(color: isDragging ? Color.black.opacity(0.12) : (isSelected ? Color.black.opacity(0.05) : .clear),
                                        radius: isDragging ? 8 : 2, y: isDragging ? 3 : 1)
                        )
                        .scaleEffect(isDragging ? 1.015 : 1.0)
                        .zIndex(isDragging ? 20 : 1)
                        .background(
                            GeometryReader { geo in
                                Color.clear.preference(key: ListRowFrameKey.self, value: [note.id: geo.frame(in: .named("notesListSpace"))])
                            }
                        )
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 0, coordinateSpace: .named("notesListSpace"))
                                .onChanged { value in
                                    if draggingId == nil && hypot(value.translation.width, value.translation.height) >= 5 {
                                        draggingId = note.id
                                    }
                                    if draggingId == note.id {
                                        reorderByPointerY(movingId: note.id, y: value.location.y)
                                    }
                                }
                                .onEnded { _ in
                                    if draggingId != nil {
                                        draggingId = nil
                                    } else {
                                        store.selectedId = note.id
                                        store.dayScope = nil
                                    }
                                }
                        )
                        .animation(.spring(response: 0.25, dampingFraction: 0.9), value: isDragging)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 24)
            }
            .coordinateSpace(name: "notesListSpace")
            .onPreferenceChange(ListRowFrameKey.self) { rowFrames = $0 }
        }
    }

    private func reorderByPointerY(movingId: String, y: CGFloat) {
        for (sibId, rect) in rowFrames where sibId != movingId {
            if y >= rect.minY && y <= rect.maxY {
                let placeAfter = y > rect.midY
                guard let curIdx = store.items.firstIndex(where: { $0.id == movingId }),
                      let sibIdx = store.items.firstIndex(where: { $0.id == sibId }) else { continue }
                if (placeAfter && curIdx < sibIdx) || (!placeAfter && curIdx > sibIdx) {
                    withAnimation(.spring(response: 0.24, dampingFraction: 0.95)) {
                        _ = store.reorderItem(movingId: movingId, targetId: sibId, placeAfter: placeAfter)
                    }
                }
                break
            }
        }
    }
}
