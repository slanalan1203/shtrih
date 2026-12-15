import UIKit
import UIKit.UIGestureRecognizerSubclass
import PencilKit
import WebKit

/// The web page owns the buttons. Hit testing passes through at their current
/// positions, even when the palette is open or the iPad is in Split View.
@MainActor
private final class BoardCanvas: PKCanvasView {
    var placement: InkPlacement?

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if event?.type == .scroll || event?.type == .transform { return false }
        return placement?.contains(point) == true && super.point(inside: point, with: event)
    }
}

/// Observe touches without recognizing a gesture, delaying a tap or taking a
/// stroke away from PencilKit. Direct touches keep the board's normal gestures.
@MainActor
private final class BoardContacts: UIGestureRecognizer {
    var forward: ((Set<UITouch>, String) -> Void)?
    var cancelled: (() -> Void)?
    private var active = Set<ObjectIdentifier>()

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches { active.insert(ObjectIdentifier(touch)) }
        forward?(touches, "down")
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        forward?(touches, "move")
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        finish(touches, "up")
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        finish(touches, "cancel")
    }

    private func finish(_ touches: Set<UITouch>, _ phase: String) {
        forward?(touches, phase)
        for touch in touches { active.remove(ObjectIdentifier(touch)) }
        if active.isEmpty { state = .failed }
    }

    override func reset() {
        if !active.isEmpty { cancelled?() }
        active.removeAll()
        super.reset()
    }
}

/// One local, append-only canvas. Only the small web handoff gets retried.
/// The connection, the server and remote drawings never set canvas.drawing.
@MainActor
final class InkSurface: NSObject, PKCanvasViewDelegate {
    private let browser: ClassroomBrowser
    private let canvas = BoardCanvas(frame: .zero)
    private let tip = UIView(frame: .zero)
    private var layout: InkLayout?
    private var brush: InkBrush?
    private var strokeBrush: InkBrush?
    private var ledger = InkLedger()
    private let delivery = InkDelivery()
    private var idle: Task<Void, Never>?
    private var used = false
    private var clearing = false
    private var contact = false
    private var sequence = 0
    private var fingers = [ObjectIdentifier: Int]()
    private var nextFinger = 0

    init(browser: ClassroomBrowser, in root: UIView) {
        self.browser = browser
        super.init()
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        // The web board supplies an explicit display color for either theme.
        canvas.overrideUserInterfaceStyle = .light
        canvas.isHidden = true
        canvas.isScrollEnabled = false
        canvas.bounces = false
        canvas.contentInsetAdjustmentBehavior = .never
        canvas.drawingPolicy = .pencilOnly
        canvas.isRulerActive = false
        canvas.delegate = self
        root.addSubview(canvas)
        tip.isHidden = true
        tip.isUserInteractionEnabled = false
        tip.layer.borderWidth = 1
        root.addSubview(tip)

        let observer = BoardContacts(target: nil, action: nil)
        observer.cancelsTouchesInView = false
        observer.delaysTouchesBegan = false
        observer.delaysTouchesEnded = false
        observer.requiresExclusiveTouchType = false
        observer.forward = { [weak self] in self?.touches($0, phase: $1) }
        observer.cancelled = { [weak self] in
            self?.cancelFingers()
            self?.pencilReleased()
        }
        canvas.addGestureRecognizer(observer)
        let hover = UIHoverGestureRecognizer(target: self, action: #selector(hoverChanged(_:)))
        hover.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        hover.cancelsTouchesInView = false
        canvas.addGestureRecognizer(hover)

        browser.onInk = { [weak self] in self?.receive($0) }
        browser.onPageExit = { [weak self] in self?.detach() }
        delivery.submit = { [weak self] packet, done in
            guard let self, let layout = self.layout else { done("stale"); return }
            self.browser.sendInk(packet, layout: layout, reply: done)
        }
        delivery.onIdle = { [weak self] in self?.scheduleRetirement() }
        delivery.onFailure = { [weak self] in
            guard let self, let layout = self.layout else { return }
            self.browser.sendInk(["kind":"retire", "sheet": self.ledger.sheet], layout: layout)
            self.detach()
            self.browser.problem?("Не удалось перенести штрих с iPad на общую доску. Проверьте последние линии и состояние урока.")
        }
    }

    func checkPage() {
        guard let layout else { return }
        guard let url = browser.web.url, browser.site.lessonMode(url) != nil,
              url.pathComponents.dropFirst(2).first?.lowercased() == layout.lesson.lowercased()
        else { detach(); return }
    }

    private func receive(_ body: [String: Any]) {
        if body["kind"] as? String == "detach" {
            if let layout, body["session"] as? String == layout.session,
               body["lesson"] as? String == layout.lesson { detach() }
            return
        }
        guard let next = InkLayout.read(body, site: browser.site, page: browser.web.url) else { return }
        if let old = layout {
            if old.session != next.session || old.lesson != next.lesson { detach() }
            else if next.revision <= old.revision { return }
        }
        layout = next
        resize()
    }

    func detach() {
        idle?.cancel()
        sequence &+= 1
        contact = false
        fingers.removeAll()
        layout = nil
        brush = nil
        strokeBrush = nil
        delivery.reset()
        canvas.placement = nil
        canvas.isHidden = true
        tip.isHidden = true
        clearDrawing()
    }

    private var drawing: Bool {
        let state = canvas.drawingGestureRecognizer.state
        return contact || ledger.active || state == .began || state == .changed
    }

    func resize() {
        guard let layout, let placement = layout.placement(in: browser.web.bounds.size) else { return }
        // Never reconfigure a drawing recognizer between pen-down and pen-up.
        guard !drawing else { return }
        let next = InkBrush(layout, at: placement)
        let previous = brush?.placement
        let moved = previous?.frame != placement.frame || previous?.origin != placement.origin ||
            previous?.zoom != placement.zoom || previous?.sx != placement.sx || previous?.sy != placement.sy
        if used && (moved || !layout.enabled || brush?.previewColor != next.previewColor) {
            collect()
            scheduleRetirement(immediate: true)
        }
        if !layout.enabled {
            cancelFingers()
            tip.isHidden = true
        }
        canvas.isHidden = !layout.enabled
        if !layout.hover || moved { tip.isHidden = true }
        canvas.placement = placement
        if canvas.frame != placement.frame {
            canvas.frame = placement.frame
            canvas.contentSize = placement.frame.size
            canvas.contentOffset = .zero
        }
        if brush?.previewColor != next.previewColor || brush?.pressure != next.pressure ||
            brush?.nativeWidth != next.nativeWidth {
            let color = inkColor(next.previewColor)
            canvas.tool = PKInkingTool(next.ink, color: color, width: next.nativeWidth)
            tip.layer.borderColor = color.cgColor
            tip.backgroundColor = color.withAlphaComponent(0.18)
        }
        brush = next
    }

    private func inkColor(_ value: String) -> UIColor {
        let rgb = UInt32(value.dropFirst(), radix: 16) ?? 0x212943
        return UIColor(red: CGFloat((rgb >> 16) & 255) / 255,
                       green: CGFloat((rgb >> 8) & 255) / 255,
                       blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }

    @objc private func hoverChanged(_ gesture: UIHoverGestureRecognizer) {
        let p = gesture.location(in: canvas)
        guard let brush, layout?.enabled == true, layout?.hover == true, !drawing,
              gesture.state == .began || gesture.state == .changed,
              canvas.placement?.contains(p) == true else { tip.isHidden = true; return }
        let size = max(6, brush.nativeWidth)
        tip.bounds.size = CGSize(width: size, height: size)
        tip.layer.cornerRadius = size / 2
        tip.center = canvas.convert(p, to: tip.superview)
        tip.isHidden = false
    }

    func canvasViewDidBeginUsingTool(_ canvasView: PKCanvasView) {
        guard let layout, let brush, !clearing, !ledger.active else { return }
        cancelFingers()
        tip.isHidden = true
        idle?.cancel()
        sequence &+= 1
        used = true
        strokeBrush = brush
        ledger.begin()
        browser.sendInk(["kind":"begin", "sheet":ledger.sheet], layout: layout)
    }

    func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
        guard !clearing, layout != nil else { return }
        ledger.end()
        // The last drawing change may arrive on either side of this callback.
        DispatchQueue.main.async { [weak self] in self?.settle() }
    }

    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        guard !clearing, !drawing, layout != nil else { return }
        collect()
        scheduleRetirement()
    }

    private func settle() {
        guard layout != nil, !drawing else { return }
        collect()
        resize()
        scheduleRetirement(immediate: canvas.isHidden)
    }

    private func collect() {
        guard !drawing, let source = strokeBrush ?? brush else { return }
        let strokes = canvas.drawing.strokes
        for index in ledger.take(count: strokes.count) {
            used = true
            delivery.add(strokes[index], brush: source, sheet: ledger.sheet)
        }
    }

    // Only retire a quiet, fully handed-off sheet. An acknowledgement for an
    // earlier sheet or the first slash of a quick X must not erase the next.
    private func scheduleRetirement(immediate: Bool = false) {
        guard used, !drawing, delivery.pending == 0 else { return }
        idle?.cancel()
        let token = sequence
        let sheet = ledger.sheet
        idle = Task { @MainActor [weak self] in
            if !immediate { try? await Task.sleep(nanoseconds: 320_000_000) }
            guard !Task.isCancelled, let self, self.sequence == token,
                  !self.drawing, self.ledger.sheet == sheet, let layout = self.layout else { return }
            self.collect()
            guard self.delivery.pending == 0 else { return }
            let count = self.canvas.drawing.strokes.count
            guard self.ledger.canRetire(sheet, count: count) else { return }
            self.browser.sendInk(["kind":"retire", "sheet":sheet], layout: layout) { [weak self] answer in
                guard let self, self.sequence == token, !self.drawing, self.delivery.pending == 0,
                      self.ledger.canRetire(sheet, count: self.canvas.drawing.strokes.count),
                      self.ledger.consumed == count else { return }
                if answer == "ok" { self.clearDrawing() }
                else if answer == "stale" { self.detach() }
                else { self.scheduleRetirement() }
            }
        }
    }

    private func clearDrawing() {
        clearing = true
        used = false
        strokeBrush = nil
        ledger.reset()
        if !canvas.drawing.strokes.isEmpty { canvas.drawing = PKDrawing() }
        clearing = false
    }

    private func pencilReleased() {
        contact = false
        let token = sequence
        DispatchQueue.main.async { [weak self] in
            guard let self, self.sequence == token, !self.contact else { return }
            let state = self.canvas.drawingGestureRecognizer.state
            if state != .began && state != .changed { self.ledger.end() }
            self.settle()
        }
    }

    private func cancelFingers() {
        guard !fingers.isEmpty, let layout else { return }
        let cancel: [[String:Any]] = fingers.values.map { ["id": $0, "phase":"cancel", "x":0, "y":0] }
        fingers.removeAll()
        browser.sendInk(["kind":"touch", "contacts":cancel], layout: layout)
    }

    private func touches(_ touches: Set<UITouch>, phase: String) {
        guard let layout, let placement = canvas.placement else { return }
        if touches.contains(where: { $0.type == .pencil }) {
            if phase == "down" {
                contact = true
                sequence &+= 1
                idle?.cancel()
                cancelFingers()
                tip.isHidden = true
            } else if phase == "up" || phase == "cancel" { pencilReleased() }
        }
        guard !drawing, layout.enabled else { return }
        var packet = [[String:Any]]()
        for touch in touches where touch.type == .direct || touch.type == .indirectPointer {
            let key = ObjectIdentifier(touch)
            if phase == "down" {
                nextFinger &+= 1
                fingers[key] = nextFinger
            }
            guard let id = fingers[key] else { continue }
            let p = placement.css(touch.location(in: canvas))
            packet.append(["id":id, "phase":phase, "x":p.x, "y":p.y])
            if phase == "up" || phase == "cancel" { fingers.removeValue(forKey: key) }
        }
        if !packet.isEmpty { browser.sendInk(["kind":"touch","contacts":packet], layout: layout) }
    }
}
