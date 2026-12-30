import SwiftUI

private struct WeekRowFrameKey: PreferenceKey {
    nonisolated(unsafe) static var defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue(), uniquingKeysWith: { $1 })
    }
}

private struct WeekRowViewportKey: PreferenceKey {
    nonisolated(unsafe) static var defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue(), uniquingKeysWith: { $1 })
    }
}

private enum MonthDragSession {
    case bar(taskId: String, mode: BarDragMode, originDate: String, origStart: String, origEnd: String, dragged: Bool)
    case emptyPending(anchorDate: String)
    case creating(taskId: String, anchorDate: String)
}

struct MonthStreamView: View {
    @Bindable var store: AppStore

    @State private var streamStartMonday: String = DateHelper.addDays(DateHelper.mondayOf(DateHelper.today()), -16 * 7)
    @State private var weekCount: Int = 52
    @State private var visibleMonthAnchorDate: String = DateHelper.today()

    // Inner scroll-content coordinates (100% invariant while scrolling!)
    @State private var weekContentFrames: [String: CGRect] = [:]
    @State private var barHitBoxes: [BarHitBox] = []
    @State private var gridWidth: CGFloat = 600

    // Unified single-gesture drag session (never drops across weeks or months!)
    @State private var dragSession: MonthDragSession? = nil
    @State private var lastClickId: String? = nil
    @State private var lastClickTime: Date = .distantPast
    @State private var didInitialScroll = false

    private let today = DateHelper.today()

    private var weekStarts: [String] {
        (0..<weekCount).map { DateHelper.addDays(streamStartMonday, $0 * 7) }
    }

    private var activeDraggingTaskId: String? {
        switch dragSession {
        case .bar(let taskId, _, _, _, _, let dragged): return dragged ? taskId : nil
        case .creating(let taskId, _): return taskId
        default: return nil
        }
    }

    var body: some View {
        ScrollViewReader { proxy in
            VStack(spacing: 0) {
                // Header
                HStack(alignment: .firstTextBaseline) {
                    Text(store.l10n.ymLabel(for: visibleMonthAnchorDate))
                        .font(.system(size: 22, weight: .semibold))
                        .tracking(-0.4)
                        .monospacedDigit()

                    Spacer()

                    HStack(spacing: 4) {
                        Button("‹") { jumpMonth(delta: -1, proxy: proxy) }
                            .buttonStyle(QuietNavButtonStyle())
                        Button(store.l10n.todayShort) {
                            let target = DateHelper.mondayOf(today)
                            withAnimation(.spring(response: 0.38, dampingFraction: 1.0)) {
                                proxy.scrollTo(target, anchor: .center)
                            }
                            visibleMonthAnchorDate = today
                        }
                        .buttonStyle(QuietNavButtonStyle(accent: true))
                        Button("›") { jumpMonth(delta: 1, proxy: proxy) }
                            .buttonStyle(QuietNavButtonStyle())
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 16)
                .padding(.bottom, 12)

                // Continuous Apple-Calendar Surface
                VStack(spacing: 0) {
                    HStack(spacing: 0) {
                        ForEach(store.l10n.weekdaysMonStart, id: \.self) { w in
                            Text(w)
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 7)
                        }
                    }
                    .background(.ultraThinMaterial)
                    .overlay(alignment: .bottom) { Divider() }

                    GeometryReader { outerGeo in
                        ScrollView(.vertical, showsIndicators: true) {
                            LazyVStack(spacing: 0) {
                                Color.clear
                                    .frame(height: 1)
                                    .onAppear {
                                        if didInitialScroll {
                                            streamStartMonday = DateHelper.addDays(streamStartMonday, -12 * 7)
                                            weekCount += 12
                                        }
                                    }

                                ForEach(weekStarts, id: \.self) { weekStart in
                                    MonthWeekRowView(
                                        weekStart: weekStart,
                                        today: today,
                                        store: store,
                                        colWidth: max(1, outerGeo.size.width / 7.0),
                                        draggingTaskId: activeDraggingTaskId
                                    )
                                    .id(weekStart)
                                    .background(
                                        GeometryReader { rowGeo in
                                            Color.clear
                                                .preference(
                                                    key: WeekRowFrameKey.self,
                                                    value: [weekStart: rowGeo.frame(in: .named("monthContent"))]
                                                )
                                                .preference(
                                                    key: WeekRowViewportKey.self,
                                                    value: [weekStart: rowGeo.frame(in: .named("monthViewport"))]
                                                )
                                        }
                                    )
                                    .onAppear {
                                        if weekStart == weekStarts.last {
                                            weekCount += 16
                                        }
                                    }
                                }
                            }
                            .coordinateSpace(name: "monthContent")
                            .contentShape(Rectangle())
                            .gesture(unifiedMonthDragGesture())
                        }
                        .coordinateSpace(name: "monthViewport")
                        .onAppear {
                            gridWidth = outerGeo.size.width
                            if !didInitialScroll {
                                let anchorWeek = DateHelper.addDays(DateHelper.mondayOf(today), -2 * 7)
                                proxy.scrollTo(anchorWeek, anchor: .top)
                                visibleMonthAnchorDate = today
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                                    didInitialScroll = true
                                }
                            }
                        }
                        .onChange(of: outerGeo.size.width) { _, newW in
                            gridWidth = newW
                        }
                        .onPreferenceChange(WeekRowFrameKey.self) { frames in
                            weekContentFrames = frames
                        }
                        .onPreferenceChange(BarHitBoxKey.self) { boxes in
                            barHitBoxes = boxes
                        }
                        .onPreferenceChange(WeekRowViewportKey.self) { vpFrames in
                            updateVisibleMonthLabel(vpFrames: vpFrames, viewportHeight: outerGeo.size.height)
                        }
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
    }

    // MARK: - Container-Level Unified Drag / Click / Resize / Reorder Engine

    private func unifiedMonthDragGesture() -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named("monthContent"))
            .onChanged { value in
                if dragSession == nil {
                    beginSession(at: value.startLocation)
                }
                updateSession(value: value)
            }
            .onEnded { value in
                endSession(value: value)
            }
    }

    private func beginSession(at startPoint: CGPoint) {
        // 1. Hit-test rendered bars first (exact bounding box in monthContent coordinates!)
        if let hitBar = barHitBoxes.last(where: { $0.rect.contains(startPoint) }),
           let task = store.items.first(where: { $0.id == hitBar.taskId }) {
            let canResize = hitBar.rect.width >= 42
            let mode: BarDragMode
            if canResize && !hitBar.continuesLeft && startPoint.x <= hitBar.rect.minX + 7 {
                mode = .resizeLeft
            } else if canResize && !hitBar.continuesRight && startPoint.x >= hitBar.rect.maxX - 7 {
                mode = .resizeRight
            } else {
                mode = .move
            }

            let originDate = dateAt(point: startPoint)?.date ?? DateHelper.addDays(hitBar.weekStart, hitBar.colStart)
            dragSession = .bar(
                taskId: task.id,
                mode: mode,
                originDate: originDate,
                origStart: task.startDate,
                origEnd: task.endDate,
                dragged: false
            )
            return
        }

        // 2. Otherwise record empty day cell for deliberate drag-to-create
        if let hit = dateAt(point: startPoint) {
            dragSession = .emptyPending(anchorDate: hit.date)
        }
    }

    private func updateSession(value: DragGesture.Value) {
        guard let session = dragSession else { return }
        let dist = hypot(value.translation.width, value.translation.height)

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

            guard let hit = dateAt(point: value.location) else { return }

            var newStart = origStart
            var newEnd = origEnd
            switch mode {
            case .move:
                let delta = DateHelper.diffDays(originDate, hit.date)
                newStart = DateHelper.addDays(origStart, delta)
                newEnd = DateHelper.addDays(origEnd, delta)
            case .resizeLeft:
                newStart = hit.date <= origEnd ? hit.date : origEnd
            case .resizeRight:
                newEnd = hit.date >= origStart ? hit.date : origStart
            }

            if let live = store.items.first(where: { $0.id == taskId }),
               (live.startDate != newStart || live.endDate != newEnd) {
                store.updateItem(taskId) {
                    $0.startDate = newStart
                    $0.endDate = newEnd
                }
            }

            // Vertical priority reorder inside hovered week row
            if mode == .move {
                let weekDays = DateHelper.weekDays(starting: hit.weekStart)
                let lanes = CalendarPacker.packWeekLanes(weekDays: weekDays, tasks: store.items)
                if lanes.count > 1,
                   let curLaneIdx = lanes.firstIndex(where: { lane in lane.contains { $0.task.id == taskId } }) {
                    let relY = value.location.y - hit.rect.minY - 30
                    let targetLaneIdx = max(0, min(lanes.count - 1, Int(floor(relY / 25.0))))
                    if targetLaneIdx != curLaneIdx {
                        let movingUp = targetLaneIdx < curLaneIdx
                        let targetIds = lanes[targetLaneIdx].map(\.task.id).filter { $0 != taskId }
                        let indices = targetIds.compactMap { tid in store.items.firstIndex(where: { $0.id == tid }) }
                        if let anchorIdx = movingUp ? indices.min() : indices.max(),
                           anchorIdx < store.items.count {
                            _ = store.reorderItem(movingId: taskId, targetId: store.items[anchorIdx].id, placeAfter: !movingUp)
                        }
                    }
                }
            }

        case .emptyPending(let anchorDate):
            // Require deliberate drag (>= 18pt) so stray clicks never spawn accidental "无标题" tasks!
            guard dist >= 18, let hit = dateAt(point: value.location) else { return }
            let s = anchorDate <= hit.date ? anchorDate : hit.date
            let e = anchorDate <= hit.date ? hit.date : anchorDate
            let created = store.createNewItem(startDate: s, endDate: e)
            dragSession = .creating(taskId: created.id, anchorDate: anchorDate)

        case .creating(let taskId, let anchorDate):
            guard let hit = dateAt(point: value.location) else { return }
            let s = anchorDate <= hit.date ? anchorDate : hit.date
            let e = anchorDate <= hit.date ? hit.date : anchorDate
            if let existing = store.items.first(where: { $0.id == taskId }),
               (existing.startDate != s || existing.endDate != e) {
                store.updateItem(taskId) {
                    $0.startDate = s
                    $0.endDate = e
                }
            }
        }
    }

    private func endSession(value: DragGesture.Value) {
        defer { dragSession = nil }
        guard let session = dragSession else { return }

        if case .bar(let taskId, _, let originDate, _, _, let dragged) = session, !dragged {
            let now = Date()
            let isDouble = (lastClickId == taskId) && now.timeIntervalSince(lastClickTime) < 0.34
            lastClickId = taskId
            lastClickTime = now

            store.selectedId = taskId
            if isDouble {
                let clickedDate = dateAt(point: value.location)?.date ?? originDate
                store.dayScope = clickedDate
            } else {
                store.dayScope = nil
            }
        }
    }

    private func dateAt(point: CGPoint) -> (date: String, weekStart: String, rect: CGRect)? {
        let colW = max(1, gridWidth / 7.0)
        let col = max(0, min(6, Int(floor(point.x / colW))))
        for (wStart, rect) in weekContentFrames {
            if point.y >= rect.minY && point.y <= rect.maxY {
                return (DateHelper.addDays(wStart, col), wStart, rect)
            }
        }
        return nil
    }

    private func updateVisibleMonthLabel(vpFrames: [String: CGRect], viewportHeight: CGFloat) {
        let probeY = min(110, viewportHeight * 0.28)
        for (weekStart, rect) in vpFrames {
            if probeY >= rect.minY && probeY <= rect.maxY {
                let midDate = DateHelper.addDays(weekStart, 3)
                if DateHelper.monthIndex(midDate) != DateHelper.monthIndex(visibleMonthAnchorDate) {
                    visibleMonthAnchorDate = midDate
                }
                break
            }
        }
    }

    private func jumpMonth(delta: Int, proxy: ScrollViewProxy) {
        let nextFirst = DateHelper.shiftMonth(visibleMonthAnchorDate, by: delta)
        let targetMonday = DateHelper.mondayOf(nextFirst)

        if targetMonday < streamStartMonday {
            let extra = Int(ceil(Double(DateHelper.diffDays(targetMonday, streamStartMonday)) / 7.0)) + 8
            streamStartMonday = DateHelper.addDays(streamStartMonday, -extra * 7)
            weekCount += extra
        } else if let last = weekStarts.last, targetMonday > last {
            let extra = Int(ceil(Double(DateHelper.diffDays(last, targetMonday)) / 7.0)) + 8
            weekCount += extra
        }

        DispatchQueue.main.async {
            withAnimation(.spring(response: 0.38, dampingFraction: 1.0)) {
                proxy.scrollTo(targetMonday, anchor: .top)
            }
            visibleMonthAnchorDate = nextFirst
        }
    }
}

private struct MonthWeekRowView: View {
    let weekStart: String
    let today: String
    @Bindable var store: AppStore
    let colWidth: CGFloat
    let draggingTaskId: String?

    private var weekDays: [String] {
        DateHelper.weekDays(starting: weekStart)
    }

    private var lanes: [[WeekSegment]] {
        CalendarPacker.packWeekLanes(weekDays: weekDays, tasks: store.items)
    }

    private var rowHeight: CGFloat {
        max(92, 32 + CGFloat(lanes.count) * 25 + 8)
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            // Day Cells Layer
            HStack(spacing: 0) {
                ForEach(weekDays, id: \.self) { day in
                    let isToday = (day == today)
                    let dayNum = DateHelper.dayNumber(day)
                    let isFirst = (dayNum == 1)
                    let mIdx = DateHelper.monthIndex(day)
                    let prevWeekSameCol = DateHelper.addDays(day, -7)
                    let isMonthTopBoundary = DateHelper.monthIndex(prevWeekSameCol) != mIdx

                    ZStack(alignment: .topLeading) {
                        Rectangle()
                            .fill(
                                isToday
                                    ? Color.accentColor.opacity(0.06)
                                    : (mIdx % 2 == 1 ? Color.primary.opacity(0.025) : Color.clear)
                            )

                        Button {
                            store.selectedDate = day
                            store.viewMode = .day
                        } label: {
                            Text(isFirst ? store.l10n.firstOfMonthBadge(for: day) : "\(dayNum)")
                                .font(.system(size: 11.5, weight: (isToday || isFirst) ? .semibold : .regular))
                                .monospacedDigit()
                                .foregroundStyle(
                                    isToday ? Color.white : (isFirst ? Color.accentColor : Color.primary.opacity(0.85))
                                )
                                .padding(.horizontal, isFirst ? 6 : 0)
                                .frame(minWidth: 24, minHeight: 24)
                                .background(
                                    Capsule()
                                        .fill(
                                            isToday
                                                ? Color.accentColor
                                                : (isFirst ? Color.accentColor.opacity(0.12) : Color.clear)
                                        )
                                )
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 4)
                        .padding(.leading, 5)
                    }
                    .frame(width: colWidth, height: rowHeight)
                    .overlay(alignment: .top) {
                        Rectangle()
                            .fill(isMonthTopBoundary ? Color.primary.opacity(0.18) : Color.primary.opacity(0.07))
                            .frame(height: isMonthTopBoundary ? 1.0 : 0.5)
                    }
                    .overlay(alignment: .trailing) {
                        Rectangle()
                            .fill(Color.primary.opacity(0.06))
                            .frame(width: 0.5)
                    }
                }
            }

            // Continuous Multi-Day Color Ribbons Layer
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(lanes.enumerated()), id: \.offset) { _, lane in
                    ZStack(alignment: .leading) {
                        ForEach(lane) { seg in
                            CalendarBarView(
                                segment: seg,
                                isSelected: store.selectedId == seg.task.id,
                                isDragging: draggingTaskId == seg.task.id,
                                compact: true,
                                colWidth: colWidth,
                                coordinateSpaceName: "monthContent",
                                untitledText: store.l10n.untitled
                            )
                        }
                    }
                    .frame(width: colWidth * 7, height: 22, alignment: .leading)
                }
            }
            .padding(.top, 30)
        }
        .frame(height: rowHeight)
    }
}

struct QuietNavButtonStyle: ButtonStyle {
    var accent: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: accent ? .medium : .regular))
            .foregroundStyle(accent ? Color.accentColor : Color.secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(configuration.isPressed ? Color.primary.opacity(0.08) : Color.clear)
            )
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.96 : 1.0)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
