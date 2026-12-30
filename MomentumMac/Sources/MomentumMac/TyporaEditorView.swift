import AppKit
import SwiftUI

struct TyporaEditorView: View {
    @Bindable var store: AppStore

    // Day sections trim trailing newlines in storage. Keep the exact draft only
    // while its corresponding saved section still matches the current item.
    @State private var dayDraft: (id: String, day: String, saved: String, text: String)?
    @FocusState private var titleFocused: Bool

    private var item: MomentumItem? {
        store.selectedItem
    }

    private var activeDayScope: String? {
        guard let item, item.type == .task else { return nil }
        return store.dayScope
    }

    var body: some View {
        Group {
            if let item {
                VStack(spacing: 0) {
                    headerSection(for: item)

                    TyporaTextView(
                        text: editorBinding(id: item.id, day: activeDayScope),
                        accentNSColor: NSColor(item.taskColor.swiftUIColor),
                        placeholder: activeDayScope.map { "\(DateHelper.shortMD($0))…" } ?? store.l10n.editorPlaceholder,
                        documentKey: "\(item.id):\(activeDayScope ?? "all")"
                    )
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .onChange(of: item.id) { dayDraft = nil }
                .onChange(of: store.dayScope) { dayDraft = nil }
            } else {
                Color.clear
            }
        }
        .background(Color(nsColor: .controlBackgroundColor))
    }

    @ViewBuilder
    private func headerSection(for item: MomentumItem) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                TextField(
                    store.l10n.titlePlaceholder,
                    text: Binding(
                        get: { store.selectedItem?.id == item.id ? store.selectedItem?.title ?? "" : item.title },
                        set: { newVal in
                            guard store.selectedItem?.id == item.id else { return }
                            store.updateItem(item.id) { $0.title = newVal }
                        }
                    )
                )
                .textFieldStyle(.plain)
                .focused($titleFocused)
                .onChange(of: store.titleFocusRequest, initial: true) { _, requestedId in
                    guard requestedId == item.id else { return }
                    titleFocused = true
                    store.titleFocusRequest = nil
                }
                .font(.system(size: 19, weight: .semibold))
                .foregroundStyle(item.done ? .secondary : .primary)
                .strikethrough(item.done)

                if let scopeDate = activeDayScope {
                    Button {
                        store.dayScope = nil
                    } label: {
                        HStack(spacing: 4) {
                            Text(DateHelper.shortMD(scopeDate))
                                .monospacedDigit()
                            Text("×")
                        }
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(item.taskColor.swiftUIColor)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(
                            Capsule().fill(item.taskColor.swiftUIColor.opacity(0.14))
                        )
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help(store.l10n.backToFullTask)
                }

                Button {
                    store.deleteItem(item.id)
                } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary.opacity(0.65))
                        .frame(width: 26, height: 26)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("\(store.l10n.deleteShort) (⌘⌫)")
            }

            if item.type == .task {
                HStack(spacing: 8) {
                    DatePicker(
                        "",
                        selection: Binding(
                            get: { DateHelper.parse(item.startDate) },
                            set: { newDate in
                                let s = DateHelper.format(newDate)
                                store.updateItem(item.id) {
                                    $0.startDate = s
                                    if $0.endDate < s { $0.endDate = s }
                                }
                            }
                        ),
                        displayedComponents: .date
                    )
                    .labelsHidden()
                    .datePickerStyle(.compact)
                    .controlSize(.small)
                    .environment(\.locale, store.language.locale)

                    Text("→")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)

                    DatePicker(
                        "",
                        selection: Binding(
                            get: { DateHelper.parse(item.endDate) },
                            set: { newDate in
                                let e = DateHelper.format(newDate)
                                store.updateItem(item.id) {
                                    $0.endDate = e
                                    if $0.endDate < $0.startDate { $0.startDate = e }
                                }
                            }
                        ),
                        displayedComponents: .date
                    )
                    .labelsHidden()
                    .datePickerStyle(.compact)
                    .controlSize(.small)
                    .environment(\.locale, store.language.locale)

                    Spacer()

                    HStack(spacing: 4) {
                        ForEach(TaskColor.allCases) { c in
                            let selected = item.color == c.rawValue
                            Button {
                                store.updateItem(item.id) { $0.color = c.rawValue }
                            } label: {
                                ZStack {
                                    Circle()
                                        .fill(c.swiftUIColor)
                                        .frame(width: 11, height: 11)
                                        .opacity(selected ? 1.0 : 0.42)
                                    if selected {
                                        Circle()
                                            .stroke(Color.primary.opacity(0.35), lineWidth: 1.5)
                                            .frame(width: 16, height: 16)
                                    }
                                }
                                .frame(width: 20, height: 20)
                                .contentShape(Circle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 20)
        .padding(.bottom, 10)
    }

    private func editorBinding(id: String, day: String?) -> Binding<String> {
        Binding(
            get: {
                guard let current = store.selectedItem, current.id == id else { return "" }
                guard let day else { return current.content }
                let saved = MarkdownHelper.extractDaySection(current.content, dateStr: day)
                if let draft = dayDraft, draft.id == id, draft.day == day, draft.saved == saved {
                    return draft.text
                }
                return saved
            },
            set: { text in
                guard store.selectedItem?.id == id, activeDayScope == day else { return }
                store.updateItem(id) { current in
                    if let day {
                        // Merge into the latest content so a mobile edit to a
                        // different day survives this keystroke.
                        current.content = MarkdownHelper.updateDaySection(current.content, dateStr: day, newBody: text)
                        let saved = MarkdownHelper.extractDaySection(current.content, dateStr: day)
                        dayDraft = (id, day, saved, text)
                    } else {
                        current.content = text
                    }
                }
            }
        )
    }

}

// MARK: - Single Native NSTextView with Live Typora-Style Markdown Rendering

private struct TyporaTextView: NSViewRepresentable {
    @Binding var text: String
    var accentNSColor: NSColor
    var placeholder: String
    var documentKey: String

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeNSView(context: Context) -> NSScrollView {
        let scrollView = NSScrollView()
        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true
        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder

        let textView = LiveMarkdownTextView()
        textView.delegate = context.coordinator
        textView.drawsBackground = false
        textView.isRichText = false
        textView.importsGraphics = false
        textView.allowsUndo = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticSpellingCorrectionEnabled = false
        textView.isAutomaticTextReplacementEnabled = false
        textView.textContainerInset = NSSize(width: 22, height: 10)
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.textContainer?.widthTracksTextView = true
        textView.textContainer?.containerSize = NSSize(width: 400, height: CGFloat.greatestFiniteMagnitude)

        textView.accentColor = accentNSColor
        textView.placeholderText = placeholder
        textView.string = text
        textView.applyLiveMarkdownStyling()

        scrollView.documentView = textView
        context.coordinator.textView = textView
        context.coordinator.lastDocumentKey = documentKey
        return scrollView
    }

    func updateNSView(_ scrollView: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let textView = scrollView.documentView as? LiveMarkdownTextView else { return }

        let accentChanged = textView.accentColor != accentNSColor
        textView.accentColor = accentNSColor
        textView.placeholderText = placeholder

        if context.coordinator.lastDocumentKey != documentKey {
            context.coordinator.lastDocumentKey = documentKey
            context.coordinator.isProgrammaticUpdate = true
            textView.string = text
            textView.undoManager?.removeAllActions()
            textView.applyLiveMarkdownStyling()
            context.coordinator.isProgrammaticUpdate = false
        } else if textView.string != text && !textView.hasMarkedText() {
            let savedSelection = textView.selectedRange()
            context.coordinator.isProgrammaticUpdate = true
            textView.string = text
            let clampedLoc = min(savedSelection.location, (text as NSString).length)
            textView.setSelectedRange(NSRange(location: clampedLoc, length: 0))
            textView.applyLiveMarkdownStyling()
            context.coordinator.isProgrammaticUpdate = false
        } else if accentChanged && !textView.hasMarkedText() {
            textView.applyLiveMarkdownStyling()
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: TyporaTextView
        weak var textView: LiveMarkdownTextView?
        var lastDocumentKey: String = ""
        var isProgrammaticUpdate = false

        init(parent: TyporaTextView) {
            self.parent = parent
        }

        func textDidChange(_ notification: Notification) {
            guard !isProgrammaticUpdate, let tv = textView else { return }
            guard !tv.hasMarkedText() else { return }

            // Auto-expand "[] " at line start into "[ ] " for effortless typing
            tv.autoExpandEmptyBracketsIfNeeded()

            let latest = tv.string
            if parent.text != latest {
                parent.text = latest
            }
            tv.applyLiveMarkdownStyling()
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard !isProgrammaticUpdate, let tv = textView else { return }
            guard !tv.hasMarkedText() else { return }
            tv.applyLiveMarkdownStyling()
        }
    }
}

// Custom NSTextView: pure plain-Markdown storage + live Typora headings, clickable checkboxes, dividers & smart Return!
@MainActor
private final class LiveMarkdownTextView: NSTextView {
    struct CheckboxHit {
        let rect: NSRect
        let tokenRange: NSRange // exact range of "[ ]" or "[x]"
        let checked: Bool
    }

    var accentColor: NSColor = .controlAccentColor
    var placeholderText: String = "" {
        didSet { needsDisplay = true }
    }

    private var checkboxHits: [CheckboxHit] = []
    private var dividerYPositions: [CGFloat] = []

    override func insertNewline(_ sender: Any?) {
        let ns = string as NSString
        let sel = selectedRange()
        guard sel.length == 0 else {
            super.insertNewline(sender)
            return
        }

        let lineRange = ns.lineRange(for: NSRange(location: sel.location, length: 0))
        let lineContent = ns.substring(with: lineRange).trimmingCharacters(in: .newlines)

        // Check if current line is a checklist line "[ ] ..." or "[x] ..." or "- [ ] ..."
        let todoPrefixPattern = #"^(\s*(?:-\s*)?)\[([ xX])\]\s?"#
        if let regex = try? NSRegularExpression(pattern: todoPrefixPattern),
           let match = regex.firstMatch(in: lineContent, range: NSRange(location: 0, length: (lineContent as NSString).length)) {
            let prefixLen = match.range.length
            let body = (lineContent as NSString).substring(from: prefixLen)
            if body.trimmingCharacters(in: .whitespaces).isEmpty {
                // Empty checkbox line + Return -> exit checklist cleanly (Typora behavior)
                let replaceRange = NSRange(location: lineRange.location, length: min(prefixLen, lineRange.length))
                if shouldChangeText(in: replaceRange, replacementString: "") {
                    textStorage?.replaceCharacters(in: replaceRange, with: "")
                    didChangeText()
                }
                return
            } else {
                // Continue checklist on next line
                let indent = (lineContent as NSString).substring(with: match.range(at: 1))
                let insertion = "\n\(indent)[ ] "
                if shouldChangeText(in: sel, replacementString: insertion) {
                    textStorage?.replaceCharacters(in: sel, with: insertion)
                    setSelectedRange(NSRange(location: sel.location + (insertion as NSString).length, length: 0))
                    didChangeText()
                }
                return
            }
        }

        super.insertNewline(sender)
    }

    func autoExpandEmptyBracketsIfNeeded() {
        let ns = string as NSString
        let sel = selectedRange()
        guard sel.length == 0, sel.location >= 3 else { return }
        let lineRange = ns.lineRange(for: NSRange(location: sel.location, length: 0))
        let offsetInLine = sel.location - lineRange.location
        if offsetInLine == 3, ns.substring(with: NSRange(location: lineRange.location, length: 3)) == "[] " {
            let target = NSRange(location: lineRange.location, length: 3)
            if shouldChangeText(in: target, replacementString: "[ ] ") {
                textStorage?.replaceCharacters(in: target, with: "[ ] ")
                setSelectedRange(NSRange(location: lineRange.location + 4, length: 0))
            }
        }
    }

    override func mouseDown(with event: NSEvent) {
        let pt = convert(event.locationInWindow, from: nil)
        for hit in checkboxHits {
            if hit.rect.insetBy(dx: -4, dy: -4).contains(pt) {
                let replacement = hit.checked ? "[ ]" : "[x]"
                if shouldChangeText(in: hit.tokenRange, replacementString: replacement) {
                    textStorage?.replaceCharacters(in: hit.tokenRange, with: replacement)
                    didChangeText()
                }
                return
            }
        }
        super.mouseDown(with: event)
    }

    override func resetCursorRects() {
        super.resetCursorRects()
        for hit in checkboxHits {
            addCursorRect(hit.rect.insetBy(dx: -3, dy: -3), cursor: .pointingHand)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)

        // Draw quiet placeholder when empty
        if string.isEmpty && !placeholderText.isEmpty {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 13.5),
                .foregroundColor: NSColor.placeholderTextColor
            ]
            let origin = NSPoint(x: textContainerInset.width + 5, y: textContainerInset.height)
            (placeholderText as NSString).draw(at: origin, withAttributes: attrs)
        }

        // Draw crisp Typora horizontal dividers
        for y in dividerYPositions {
            let lineRect = NSRect(
                x: textContainerInset.width + 4,
                y: y,
                width: max(0, bounds.width - textContainerInset.width * 2 - 8),
                height: 1
            )
            NSColor.separatorColor.withAlphaComponent(0.6).setFill()
            lineRect.fill()
        }

        // Draw crisp tactile checkboxes over [ ] / [x] tokens
        for hit in checkboxHits {
            let box = hit.rect
            let path = NSBezierPath(roundedRect: box, xRadius: 3.5, yRadius: 3.5)
            if hit.checked {
                accentColor.setFill()
                path.fill()
                // White checkmark
                let check = NSBezierPath()
                check.lineWidth = 1.7
                check.lineCapStyle = .round
                check.lineJoinStyle = .round
                check.move(to: NSPoint(x: box.minX + 3.2, y: box.midY + 0.2))
                check.line(to: NSPoint(x: box.minX + 5.7, y: box.maxY - 3.2))
                check.line(to: NSPoint(x: box.maxX - 3.0, y: box.minY + 3.4))
                NSColor.white.setStroke()
                check.stroke()
            } else {
                NSColor.controlBackgroundColor.setFill()
                path.fill()
                NSColor.secondaryLabelColor.withAlphaComponent(0.55).setStroke()
                path.lineWidth = 1.35
                path.stroke()
            }
        }
    }

    func applyLiveMarkdownStyling() {
        guard let storage = textStorage,
              let lm = layoutManager,
              let tc = textContainer else { return }

        let fullString = storage.string
        let ns = fullString as NSString
        let fullRange = NSRange(location: 0, length: ns.length)
        let cursorLoc = selectedRange().location

        let baseFont = NSFont.systemFont(ofSize: 13.5, weight: .regular)
        let basePara = NSMutableParagraphStyle()
        basePara.lineSpacing = 4
        basePara.paragraphSpacing = 3

        let h1Font = NSFont.systemFont(ofSize: 17, weight: .semibold)
        let h1Para = NSMutableParagraphStyle()
        h1Para.paragraphSpacingBefore = 10
        h1Para.paragraphSpacing = 4

        let h2Font = NSFont.systemFont(ofSize: 14, weight: .semibold)
        let h2Para = NSMutableParagraphStyle()
        h2Para.paragraphSpacingBefore = 10
        h2Para.paragraphSpacing = 3

        // Reset base attributes cleanly
        storage.beginEditing()
        storage.setAttributes([
            .font: baseFont,
            .foregroundColor: NSColor.labelColor.withAlphaComponent(0.92),
            .paragraphStyle: basePara
        ], range: fullRange)

        var pendingCheckTokens: [(range: NSRange, checked: Bool)] = []
        var pendingDividerLines: [NSRange] = []

        var idx = 0
        while idx < ns.length {
            let lineRange = ns.lineRange(for: NSRange(location: idx, length: 0))
            let rawLine = ns.substring(with: lineRange)
            let lineNoNL = rawLine.trimmingCharacters(in: .newlines)
            let lineContentRange = NSRange(location: lineRange.location, length: (lineNoNL as NSString).length)
            let cursorOnLine = (cursorLoc >= lineRange.location && cursorLoc <= lineRange.location + lineContentRange.length)

            if lineNoNL.hasPrefix("## ") {
                storage.addAttributes([
                    .font: h2Font,
                    .foregroundColor: accentColor,
                    .paragraphStyle: h2Para
                ], range: lineContentRange)
                let prefixRange = NSRange(location: lineRange.location, length: 3)
                if cursorOnLine {
                    storage.addAttribute(.foregroundColor, value: accentColor.withAlphaComponent(0.42), range: prefixRange)
                } else {
                    // Typora live hide: collapse "## " cleanly when cursor leaves line
                    storage.addAttributes([
                        .font: NSFont.systemFont(ofSize: 0.01),
                        .foregroundColor: NSColor.clear
                    ], range: prefixRange)
                }
            } else if lineNoNL.hasPrefix("# ") {
                storage.addAttributes([
                    .font: h1Font,
                    .foregroundColor: NSColor.labelColor,
                    .paragraphStyle: h1Para
                ], range: lineContentRange)
                let prefixRange = NSRange(location: lineRange.location, length: 2)
                if cursorOnLine {
                    storage.addAttribute(.foregroundColor, value: NSColor.tertiaryLabelColor, range: prefixRange)
                } else {
                    storage.addAttributes([
                        .font: NSFont.systemFont(ofSize: 0.01),
                        .foregroundColor: NSColor.clear
                    ], range: prefixRange)
                }
            } else if lineNoNL.trimmingCharacters(in: .whitespaces) == "---" {
                if cursorOnLine {
                    storage.addAttribute(.foregroundColor, value: NSColor.tertiaryLabelColor, range: lineContentRange)
                } else {
                    storage.addAttribute(.foregroundColor, value: NSColor.clear, range: lineContentRange)
                    pendingDividerLines.append(lineContentRange)
                }
            } else if let todoRegex = try? NSRegularExpression(pattern: #"^(\s*(?:-\s*)?)(\[([ xX])\])(\s?)"#),
                      let m = todoRegex.firstMatch(in: lineNoNL, range: NSRange(location: 0, length: (lineNoNL as NSString).length)) {
                let checkedStr = (lineNoNL as NSString).substring(with: m.range(at: 3))
                let checked = checkedStr.lowercased() == "x"
                let bracketLocalRange = m.range(at: 2)
                let bracketGlobalRange = NSRange(location: lineRange.location + bracketLocalRange.location, length: bracketLocalRange.length)

                // Hide raw "[ ]" / "[x]" glyphs visually while preserving exact character layout space for our drawn checkbox
                storage.addAttributes([
                    .foregroundColor: NSColor.clear,
                    .font: NSFont.monospacedSystemFont(ofSize: 12.5, weight: .regular)
                ], range: bracketGlobalRange)

                // Hide optional "- " prefix cleanly when not editing
                let dashPrefixRange = NSRange(location: lineRange.location, length: m.range(at: 1).length)
                if dashPrefixRange.length > 0 && !cursorOnLine {
                    storage.addAttribute(.foregroundColor, value: NSColor.clear, range: dashPrefixRange)
                }

                let textStart = lineRange.location + m.range.length
                let textLen = max(0, lineRange.location + lineContentRange.length - textStart)
                if textLen > 0 && checked {
                    let bodyRange = NSRange(location: textStart, length: textLen)
                    storage.addAttributes([
                        .foregroundColor: NSColor.secondaryLabelColor,
                        .strikethroughStyle: NSUnderlineStyle.single.rawValue,
                        .strikethroughColor: NSColor.secondaryLabelColor.withAlphaComponent(0.75)
                    ], range: bodyRange)
                }
                pendingCheckTokens.append((range: bracketGlobalRange, checked: checked))
            }

            idx = lineRange.location + max(1, lineRange.length)
        }

        storage.endEditing()

        // Ensure layout is up-to-date so checkbox & divider screen rects are pixel-accurate
        lm.ensureLayout(for: tc)
        var newHits: [CheckboxHit] = []
        for item in pendingCheckTokens {
            let glyphRange = lm.glyphRange(forCharacterRange: item.range, actualCharacterRange: nil)
            var rect = lm.boundingRect(forGlyphRange: glyphRange, in: tc)
            rect.origin.x += textContainerOrigin.x
            rect.origin.y += textContainerOrigin.y
            let size: CGFloat = 14
            let box = NSRect(
                x: rect.minX + max(0, (rect.width - size) / 2),
                y: rect.midY - size / 2,
                width: size,
                height: size
            )
            newHits.append(CheckboxHit(rect: box, tokenRange: item.range, checked: item.checked))
        }

        var newDividers: [CGFloat] = []
        for r in pendingDividerLines {
            let glyphRange = lm.glyphRange(forCharacterRange: r, actualCharacterRange: nil)
            let rect = lm.boundingRect(forGlyphRange: glyphRange, in: tc)
            newDividers.append(rect.midY + textContainerOrigin.y)
        }

        checkboxHits = newHits
        dividerYPositions = newDividers
        window?.invalidateCursorRects(for: self)
        needsDisplay = true
    }
}
