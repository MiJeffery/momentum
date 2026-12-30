import AppKit
import SwiftUI

private enum WeekDragSession {
    case bar(taskId: String, mode: BarDragMode, originDate: String, origStart: String, origEnd: String, dragged: Bool)
    case emptyPending(anchorDate: String)
    case creating(taskId: String, anchorDate: String)
}

struct WeekCalendarView: View {
    @Bindable var store: AppStore

    @State private var barHitBoxes: [BarHitBox] = []
    @State private var dragSession: WeekDragSession? = nil
    @State private var lastClickId: String? = nil
    @State private var lastClickTime: Date = .distantPast
    @State private var lastEmptyClick: (day: String, point: CGPoint, time: Date)?

    private let today = DateHelper.today()

    private var weekDays: [String] {
        DateHelper.weekDays(starting: store.weekStart)
    }

    private var lanes: [[WeekSegment]] {
        CalendarPacker.packWeekLanes(weekDays: weekDays, tasks: store.items)
    }

    private var activeDraggingTaskId: String? {
        switch dragSession {
        case .bar(let taskId, _, _, _, _, let dragged): return dragged ? taskId : nil
        case .creating(let taskId, _): return taskId
        default: return nil
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            // Header
            HStack(alignment: .firstTextBaseline) {
                Text("\(DateHelper.shortMD(weekDays.first ?? today)) – \(DateHelper.shortMD(weekDays.last ?? today))")
                    .font(.system(size: 22, weight: .semibold))
                    .tracking(-0.4)
                    .monospacedDigit()

                Spacer()

                HStack(spacing: 4) {
                    Button("‹") { store.weekStart = DateHelper.addDays(store.weekStart, -7) }
                        .buttonStyle(QuietNavButtonStyle())
                    Button(store.l10n.todayShort) { store.weekStart = DateHelper.mondayOf(today) }
                        .buttonStyle(QuietNavButtonStyle(accent: store.weekStart == DateHelper.mondayOf(today)))
                    Button("›") { store.weekStart = DateHelper.addDays(store.weekStart, 7) }
                        .buttonStyle(QuietNavButtonStyle())
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 16)
            .padding(.bottom, 12)

            // Week Calendar Surface
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    ForEach(weekDays, id: \.self) { day in
                        let isToday = (day == today)
                        Button {
                            store.selectedDate = day
                            store.viewMode = .day
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(store.l10n.weekdayHeaderShort(for: day))
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(isToday ? Color.accentColor : Color.secondary)
                                Text("\(DateHelper.dayNumber(day))")
                                    .font(.system(size: 14, weight: isToday ? .semibold : .medium))
                                    .monospacedDigit()
                                    .foregroundStyle(isToday ? Color.accentColor : Color.primary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .background(.ultraThinMaterial)
                .overlay(alignment: .bottom) { Divider() }

                GeometryReader { geo in
                    let colW = max(1, geo.size.width / 7.0)
                    ScrollView(.vertical, showsIndicators: false) {
                        ZStack(alignment: .topLeading) {
                            // 7 background columns
                            HStack(spacing: 0) {
                                ForEach(weekDays, id: \.self) { day in
                                    Rectangle()
                                        .fill(day == today ? Color.accentColor.opacity(0.035) : Color.clear)
                                        .frame(width: colW)
                                        .overlay(alignment: .trailing) {
                                            Rectangle()
                                                .fill(Color.primary.opacity(0.06))
                                                .frame(width: 0.5)
                                        }
                                }
                            }
                            .frame(minHeight: max(geo.size.height, CGFloat(lanes.count) * 40 + 60))

                            // Connected Lanes
                            VStack(alignment: .leading, spacing: 8) {
                                ForEach(Array(lanes.enumerated()), id: \.offset) { _, lane in
                                    ZStack(alignment: .leading) {
                                        ForEach(lane) { seg in
                                            CalendarBarView(
                                                segment: seg,
                                                isSelected: store.selectedId == seg.task.id,
                                                isDragging: activeDraggingTaskId == seg.task.id,
                                                compact: false,
                                                colWidth: colW,
                                                coordinateSpaceName: "weekContent",
                                                untitledText: store.l10n.untitled
                                            )
                                        }
                                    }
                                    .frame(width: geo.size.width, height: 32, alignment: .leading)
                                }
                            }
                            .padding(.top, 12)
                            .padding(.bottom, 24)
                        }
                        .coordinateSpace(name: "weekContent")
                        .contentShape(Rectangle())
                        .gesture(unifiedWeekDragGesture(colW: colW))
                    }
                    .onPreferenceChange(BarHitBoxKey.self) { barHitBoxes = $0 }
                }
            }
            .background(Color(nsColor: .controlBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(Color.primary.opacity(0.08), lineWidth: 1)
            )
            .padding(.horizontal, 14)
            .padding(.bottom, 14)
        }
    }

    private func dateAt(x: CGFloat, colW: CGFloat) -> String {
        let col = max(0, min(6, Int(floor(x / max(1, colW)))))
        return DateHelper.addDays(store.weekStart, col)
    }

    private func unifiedWeekDragGesture(colW: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named("weekContent"))
            .onChanged { value in
                if dragSession == nil {
                    if let hitBar = barHitBoxes.last(where: { $0.rect.contains(value.startLocation) }),
                       let task = store.items.first(where: { $0.id == hitBar.taskId }) {
                        let canResize = hitBar.rect.width >= 42
                        let mode: BarDragMode
                        if canResize && !hitBar.continuesLeft && value.startLocation.x <= hitBar.rect.minX + 7 {
                            mode = .resizeLeft
                        } else if canResize && !hitBar.continuesRight && value.startLocation.x >= hitBar.rect.maxX - 7 {
                            mode = .resizeRight
                        } else {
                            mode = .move
                        }
                        let originDate = dateAt(x: value.startLocation.x, colW: colW)
                        dragSession = .bar(
                            taskId: task.id,
                            mode: mode,
                            originDate: originDate,
                            origStart: task.startDate,
                            origEnd: task.endDate,
                            dragged: false
                        )
                    } else {
                        dragSession = .emptyPending(anchorDate: dateAt(x: value.startLocation.x, colW: colW))
                    }
                }

                guard let session = dragSession else { return }
                let dist = hypot(value.translation.width, value.translation.height)
                let hoverDate = dateAt(x: value.location.x, colW: colW)

                switch session {
                case .bar(let taskId, let mode, let originDate, let origStart, let origEnd, let alreadyDragged):
                    if !alreadyDragged && dist < 5 { return }
                    if !alreadyDragged {
                        dragSession = .bar(
                            taskId: taskId,
                            mode: mode,
                            originDate: originDate,
                            origStart: origStart,
                            origEnd: origEnd,
                            dragged: true
                        )
                        store.selectedId = taskId
                        store.dayScope = nil
                    }

                    var newStart = origStart
                    var newEnd = origEnd
                    switch mode {
                    case .move:
                        let delta = DateHelper.diffDays(originDate, hoverDate)
                        newStart = DateHelper.addDays(origStart, delta)
                        newEnd = DateHelper.addDays(origEnd, delta)
                    case .resizeLeft:
                        newStart = hoverDate <= origEnd ? hoverDate : origEnd
                    case .resizeRight:
                        newEnd = hoverDate >= origStart ? hoverDate : origStart
                    }

                    if let live = store.items.first(where: { $0.id == taskId }),
                       (live.startDate != newStart || live.endDate != newEnd) {
                        store.updateItem(taskId) {
                            $0.startDate = newStart
                            $0.endDate = newEnd
                        }
                    }

                    if mode == .move {
                        let curLanes = CalendarPacker.packWeekLanes(weekDays: weekDays, tasks: store.items)
                        if curLanes.count > 1,
                           let curLaneIdx = curLanes.firstIndex(where: { lane in lane.contains { $0.task.id == taskId } }) {
                            let targetLaneIdx = max(0, min(curLanes.count - 1, Int(floor((value.location.y - 12) / 40.0))))
                            if targetLaneIdx != curLaneIdx {
                                let movingUp = targetLaneIdx < curLaneIdx
                                let targetIds = curLanes[targetLaneIdx].map(\.task.id).filter { $0 != taskId }
                                let indices = targetIds.compactMap { tid in store.items.firstIndex(where: { $0.id == tid }) }
                                if let anchorIdx = movingUp ? indices.min() : indices.max(),
                                   anchorIdx < store.items.count {
                                    _ = store.reorderItem(movingId: taskId, targetId: store.items[anchorIdx].id, placeAfter: !movingUp)
                                }
                            }
                        }
                    }

                case .emptyPending(let anchorDate):
                    guard dist >= 18 else { return }
                    let s = anchorDate <= hoverDate ? anchorDate : hoverDate
                    let e = anchorDate <= hoverDate ? hoverDate : anchorDate
                    let created = store.createNewItem(startDate: s, endDate: e)
                    dragSession = .creating(taskId: created.id, anchorDate: anchorDate)

                case .creating(let taskId, let anchorDate):
                    let s = anchorDate <= hoverDate ? anchorDate : hoverDate
                    let e = anchorDate <= hoverDate ? hoverDate : anchorDate
                    if let existing = store.items.first(where: { $0.id == taskId }),
                       (existing.startDate != s || existing.endDate != e) {
                        store.updateItem(taskId) {
                            $0.startDate = s
                            $0.endDate = e
                        }
                    }
                }
            }
            .onEnded { value in
                defer { dragSession = nil }
                // Only a press that stayed on empty space can be part of a double-click.
                // A bar interaction or a completed drag-to-create breaks the sequence.
                let previous = lastEmptyClick
                lastEmptyClick = nil
                if case .emptyPending(let day) = dragSession {
                    lastClickId = nil
                    let point = value.startLocation
                    guard hypot(value.translation.width, value.translation.height) < 5,
                          dateAt(x: value.location.x, colW: colW) == day else { return }
                    if let previous, previous.day == day,
                       value.time.timeIntervalSince(previous.time) <= NSEvent.doubleClickInterval,
                       hypot(point.x - previous.point.x, point.y - previous.point.y) < 5 {
                        let item = store.createNewItem(startDate: day, endDate: day)
                        store.titleFocusRequest = item.id
                    } else {
                        lastEmptyClick = (day, point, value.time)
                    }
                } else if case .bar(let taskId, _, _, _, _, let dragged) = dragSession, !dragged {
                    let now = Date()
                    let isDouble = (lastClickId == taskId) && now.timeIntervalSince(lastClickTime) < 0.34
                    lastClickId = taskId
                    lastClickTime = now
                    store.selectedId = taskId
                    store.dayScope = isDouble ? dateAt(x: value.location.x, colW: colW) : nil
                }
            }
    }
}
