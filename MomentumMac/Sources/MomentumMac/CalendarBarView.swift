import AppKit
import SwiftUI

enum BarDragMode: Equatable {
    case move
    case resizeLeft
    case resizeRight
}

struct BarHitBox: Equatable {
    let taskId: String
    let weekStart: String
    let colStart: Int
    let colEnd: Int
    let continuesLeft: Bool
    let continuesRight: Bool
    let rect: CGRect
}

struct BarHitBoxKey: PreferenceKey {
    nonisolated(unsafe) static var defaultValue: [BarHitBox] = []
    static func reduce(value: inout [BarHitBox], nextValue: () -> [BarHitBox]) {
        value.append(contentsOf: nextValue())
    }
}

struct CalendarBarView: View {
    let segment: WeekSegment
    let isSelected: Bool
    let isDragging: Bool
    let compact: Bool
    let colWidth: CGFloat
    let coordinateSpaceName: String
    var untitledText: String = "无标题"
    var arrivalOffset: CGFloat?

    @State private var isHovering = false

    private var barWidth: CGFloat {
        max(16, CGFloat(segment.colEnd - segment.colStart + 1) * colWidth - (compact ? 2 : 4))
    }

    private var barX: CGFloat {
        CGFloat(segment.colStart) * colWidth + (compact ? 1 : 2)
    }

    private var barHeight: CGFloat {
        compact ? 22 : 32
    }

    private var color: Color {
        segment.task.taskColor.swiftUIColor
    }

    private var stats: (done: Int, total: Int) {
        MarkdownHelper.checkStats(segment.task.content)
    }

    private var canShowResizeEdge: Bool {
        barWidth >= 42
    }

    var body: some View {
        let leftRadius: CGFloat = segment.continuesLeft ? 0 : 6
        let rightRadius: CGFloat = segment.continuesRight ? 0 : 6
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: leftRadius,
            bottomLeadingRadius: leftRadius,
            bottomTrailingRadius: rightRadius,
            topTrailingRadius: rightRadius
        )

        ZStack(alignment: .leading) {
            shape
                .fill(isSelected ? color : color.opacity(isHovering ? 0.24 : 0.16))

            if !isSelected && !segment.continuesLeft {
                HStack(spacing: 0) {
                    UnevenRoundedRectangle(
                        topLeadingRadius: 6,
                        bottomLeadingRadius: 6,
                        bottomTrailingRadius: 0,
                        topTrailingRadius: 0
                    )
                    .fill(color)
                    .frame(width: 3)
                    Spacer(minLength: 0)
                }
            }

            HStack(spacing: 6) {
                Text(segment.task.title.isEmpty ? untitledText : segment.task.title)
                    .font(.system(size: compact ? 11.5 : 12.5, weight: .medium))
                    .foregroundStyle(isSelected ? Color.white : Color.primary)
                    .strikethrough(segment.task.done)
                    .lineLimit(1)
                    .truncationMode(.tail)

                Spacer(minLength: 2)

                if !compact && stats.total > 0 {
                    Text("\(stats.done)/\(stats.total)")
                        .font(.system(size: 11, weight: .regular).monospacedDigit())
                        .foregroundStyle(isSelected ? Color.white.opacity(0.85) : Color.secondary)
                }
            }
            .padding(.leading, segment.continuesLeft ? 6 : 9)
            .padding(.trailing, 8)
            .allowsHitTesting(false)

            // Visual edge resize hints (actual drag is handled uniformly at container level)
            if canShowResizeEdge {
                HStack(spacing: 0) {
                    if !segment.continuesLeft {
                        ResizeEdgeHint(isVisible: isHovering || isDragging, tint: isSelected ? .white : color)
                    }
                    Spacer(minLength: 0)
                    if !segment.continuesRight {
                        ResizeEdgeHint(isVisible: isHovering || isDragging, tint: isSelected ? .white : color)
                    }
                }
            }
        }
        .frame(width: barWidth, height: barHeight)
        .overlay {
            if arrivalOffset != nil {
                shape.strokeBorder(.white.opacity(0.85), lineWidth: 1.5)
                    .shadow(color: color.opacity(0.8), radius: 6)
                    .allowsHitTesting(false)
            }
        }
        .opacity(segment.task.done ? 0.48 : 1.0)
        .shadow(
            color: isDragging ? Color.black.opacity(0.18) : (isSelected ? color.opacity(0.22) : .clear),
            radius: isDragging ? 8 : 3,
            y: isDragging ? 3 : 1
        )
        .scaleEffect(isDragging ? 1.02 : 1.0)
        .background(
            GeometryReader { geo in
                Color.clear.preference(
                    key: BarHitBoxKey.self,
                    value: [
                        BarHitBox(
                            taskId: segment.task.id,
                            weekStart: segment.weekStart,
                            colStart: segment.colStart,
                            colEnd: segment.colEnd,
                            continuesLeft: segment.continuesLeft,
                            continuesRight: segment.continuesRight,
                            rect: geo.frame(in: .named(coordinateSpaceName))
                        )
                    ]
                )
            }
        )
        .offset(x: barX)
        .zIndex(isDragging ? 50 : (isSelected ? 10 : 1))
        .onHover { hovering in
            isHovering = hovering
        }
        .animation(.spring(response: 0.22, dampingFraction: 0.92), value: isDragging)
        .transition(.asymmetric(
            insertion: arrivalOffset.map { .offset(y: $0).combined(with: .opacity) } ?? .identity,
            removal: .identity
        ))
    }
}

private struct ResizeEdgeHint: View {
    let isVisible: Bool
    let tint: Color

    var body: some View {
        Rectangle()
            .fill(Color.clear)
            .frame(width: 7)
            .overlay {
                Capsule()
                    .fill(tint.opacity(isVisible ? 0.65 : 0))
                    .frame(width: 2, height: 10)
            }
            .onHover { inside in
                if inside {
                    NSCursor.resizeLeftRight.push()
                } else {
                    NSCursor.pop()
                }
            }
    }
}
