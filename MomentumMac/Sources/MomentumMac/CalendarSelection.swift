import SwiftUI

// Keep the draft out of the task list. Changing lane counts during a drag would
// move the week boundaries underneath the pointer.
enum CalendarDragSession {
    case bar(taskId: String, mode: BarDragMode, originDate: String, origStart: String, origEnd: String, dragged: Bool)
    case emptyPending(anchorDate: String)
    case selecting(CalendarSelection)

    var selection: CalendarSelection? {
        if case .selecting(let draft) = self { return draft }
        return nil
    }

    var movingTask: String? {
        if case .bar(let id, _, _, _, _, true) = self { return id }
        return nil
    }
}

struct CalendarSelection {
    let anchor: String
    let end: String
    let pointerY: CGFloat

    var startDate: String { min(anchor, end) }
    var endDate: String { max(anchor, end) }

    var dayCount: Int { DateHelper.diffDays(startDate, endDate) + 1 }

    // Dates use only visible rows. LazyVStack may have more rows loaded outside
    // the viewport. Ignore slight vertical jitter across a week boundary.
    static func monthHit(_ point: CGPoint, frames: [String: CGRect], viewport: CGSize,
                         previousDate: String? = nil) -> (date: String, weekStart: String, rect: CGRect)? {
        guard CGRect(origin: .zero, size: viewport).contains(point),
              let (week, row) = frames.first(where: { $0.value.contains(point) }), row.width > 0 else { return nil }
        if let previousDate, DateHelper.mondayOf(previousDate) != week,
           !row.insetBy(dx: 0, dy: 6).contains(point) { return nil }
        let col = min(6, Int((point.x - row.minX) * 7 / row.width))
        return (DateHelper.addDays(week, col), week, row)
    }

    // New tasks go into the first lane. The preview starts under the pointer.
    func offset(compact: Bool, height: CGFloat) -> CGFloat {
        let top: CGFloat = compact ? 30 : 12
        let barHeight: CGFloat = compact ? 22 : 32
        return max(0, min(pointerY - barHeight / 2, height - barHeight - 2) - top)
    }

    @MainActor
    func commit(to store: AppStore) -> CalendarArrival {
        let item = store.createNewItem(startDate: startDate, endDate: endDate)
        return CalendarArrival(id: item.id, selection: self)
    }
}

struct CalendarArrival {
    let id: String
    let selection: CalendarSelection
}

struct CalendarSelectionPreview: View {
    let selection: CalendarSelection?
    let weekStart: String
    let colWidth: CGFloat
    let height: CGFloat
    let compact: Bool
    let itemCount: Int
    let chinese: Bool

    var body: some View {
        if let draft = selection, draft.endDate >= weekStart,
           draft.startDate <= DateHelper.addDays(weekStart, 6) {
            let left = max(0, DateHelper.diffDays(weekStart, draft.startDate))
            let right = min(6, DateHelper.diffDays(weekStart, draft.endDate))
            let delta = draft.offset(compact: compact, height: height)
            let inset: CGFloat = compact ? 1 : 2
            let top: CGFloat = compact ? 30 : 12
            let color = TaskColor.allCases[itemCount % TaskColor.allCases.count].swiftUIColor
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(color.opacity(0.84).gradient)
                .overlay {
                    Group {
                        if draft.startDate == draft.endDate {
                            Text(DateHelper.shortMD(draft.startDate))
                        } else {
                            let length = chinese ? "\(draft.dayCount) 天" : "\(draft.dayCount) days"
                            ViewThatFits(in: .horizontal) {
                                Text("\(DateHelper.shortMD(draft.startDate)) – \(DateHelper.shortMD(draft.endDate)) · \(length)")
                                Text(length)
                            }
                        }
                    }
                    .font(.system(size: compact ? 11.5 : 12.5, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .padding(.horizontal, 5)
                }
                .frame(width: max(1, colWidth * CGFloat(right - left + 1) - inset * 2), height: compact ? 22 : 32)
                .shadow(color: color.opacity(0.3), radius: 5, y: 2)
                .offset(x: colWidth * CGFloat(left) + inset, y: top + delta)
                .allowsHitTesting(false)
                .transition(.asymmetric(insertion: .identity, removal: .offset(y: -delta).combined(with: .opacity)))
        }
    }
}
