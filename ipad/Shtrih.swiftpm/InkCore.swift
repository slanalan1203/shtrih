import Foundation
import CoreGraphics
import PencilKit

/// The web board is the authority for the viewport and tool. The PencilKit
/// canvas uses local UIKit points. A stroke owns its transform from pen-down.
struct InkLayout: Decodable, Equatable, Sendable {
    let kind: String
    let version: Int
    let lesson, session: String
    let revision: Int
    let enabled, pressure, hover: Bool
    let color: String
    let previewColor: String?
    let width: CGFloat
    let screen, frame, view: [CGFloat]
    let holes: [[CGFloat]]

    static func read(_ body: Any, site: SchoolSite, page: URL?) -> Self? {
        guard let page, site.lessonMode(page) != nil,
              let data = body as? [String: Any], data.count <= 20,
              let holes = data["holes"] as? [Any], holes.count <= 48,
              JSONSerialization.isValidJSONObject(data),
              let encoded = try? JSONSerialization.data(withJSONObject: data), encoded.count < 16_384,
              let s = try? JSONDecoder().decode(Self.self, from: encoded),
              s.version == 1, s.kind == "layout", s.revision > 0,
              UUID(uuidString: s.session) != nil, UUID(uuidString: s.lesson) != nil,
              page.pathComponents.dropFirst(2).first?.lowercased() == s.lesson.lowercased(),
              ["#212943","#4659ed","#009e86","#f06b39","#da407f","#9256d9"].contains(s.color),
              (s.previewColor ?? s.color).range(of: "^#[a-fA-F0-9]{6}$", options: .regularExpression) != nil,
              (1...16).contains(s.width), s.screen.count == 2,
              s.screen.allSatisfy({ (1...16_384).contains($0) }),
              s.view.count == 3, abs(s.view[0]) <= 100_000_000, abs(s.view[1]) <= 100_000_000,
              (0.000001...6).contains(s.view[2]), s.frame.count == 4,
              ([s.frame] + s.holes).allSatisfy({ r in
                  r.count == 4 && abs(r[0]) <= 16_384 && abs(r[1]) <= 16_384 &&
                      (0.01...16_384).contains(r[2]) && (0.01...16_384).contains(r[3])
              }) else { return nil }
        return s
    }

    func placement(in size: CGSize) -> InkPlacement? {
        guard size.width > 0, size.height > 0, size.width.isFinite, size.height.isFinite else { return nil }
        let sx = size.width / screen[0], sy = size.height / screen[1]
        func rect(_ a: [CGFloat]) -> CGRect {
            CGRect(x: a[0]*sx, y: a[1]*sy, width: a[2]*sx, height: a[3]*sy)
        }
        let board = rect(frame)
        let local = holes.map { rect($0).offsetBy(dx: -board.minX, dy: -board.minY) }
        return InkPlacement(frame: board, holes: local, sx: sx, sy: sy,
                            origin: CGPoint(x: view[0], y: view[1]), zoom: view[2])
    }
}

struct InkPlacement: Equatable, Sendable {
    let frame: CGRect
    let holes: [CGRect]
    let sx, sy: CGFloat
    let origin: CGPoint
    let zoom: CGFloat

    func contains(_ p: CGPoint) -> Bool {
        CGRect(origin: .zero, size: frame.size).contains(p) && !holes.contains(where: { $0.contains(p) })
    }

    func world(_ p: CGPoint) -> CGPoint {
        CGPoint(x: (p.x / sx - origin.x) / zoom, y: (p.y / sy - origin.y) / zoom)
    }

    func css(_ p: CGPoint) -> CGPoint {
        CGPoint(x: (frame.minX + p.x) / sx, y: (frame.minY + p.y) / sy)
    }
}

struct InkBrush: Sendable {
    let color, previewColor: String
    let width, nativeWidth: CGFloat
    let placement: InkPlacement
    let pressure: Bool
    var ink: PKInkingTool.InkType { pressure ? .pen : .monoline }

    init(_ layout: InkLayout, at placement: InkPlacement) {
        color = layout.color
        previewColor = layout.previewColor ?? layout.color
        width = layout.width
        pressure = layout.pressure
        self.placement = placement
        let type: PKInkingTool.InkType = layout.pressure ? .pen : .monoline
        let range = type.validWidthRange
        nativeWidth = min(range.upperBound, max(range.lowerBound, width * placement.zoom * placement.sx))
    }
}

/// PencilKit stores spline control points. Interpolating on the actual curve
/// keeps corners, dots and the two ends of very short pen strokes intact.
struct InkLine: Encodable, Sendable {
    let id: String
    let color: String
    let width: CGFloat
    let points: [[CGFloat]]

    init?(_ stroke: PKStroke, brush: InkBrush) {
        let path = stroke.path
        guard let first = path.first else { return nil }
        id = UUID().uuidString.lowercased()
        color = brush.color
        width = brush.width
        let transform = stroke.transform
        var output = [[CGFloat]]()
        func append(_ sample: PKStrokePoint) {
            let p = brush.placement.world(sample.location.applying(transform))
            let x = (p.x * 10).rounded() / 10, y = (p.y * 10).rounded() / 10
            if let last = output.last, last[0] == x && last[1] == y { return }
            var value = [x, y]
            if brush.pressure {
                // Invert the shared brush's diameter formula using PencilKit's
                // measured nib width, which already incorporates force and tilt.
                let ratio = sample.size.width / brush.nativeWidth
                let normalized = min(1, max(0, (ratio - 0.32) / 1.36))
                value.append((normalized * 100).rounded() / 100)
            }
            output.append(value)
        }
        if path.count == 1 {
            append(first)
        } else {
            for sample in path.interpolatedPoints(by: .distance(1.25)) { append(sample) }
            if output.isEmpty { append(first) }
            if let last = path.last { append(last) }
        }
        // Keep both ends even for exceptionally long continuous gestures.
        if output.count > 48_000 {
            let stride = Double(output.count - 1) / 47_999
            output = (0..<48_000).map { output[Int((Double($0) * stride).rounded())] }
        }
        points = output
    }
}

/// Append-only while the Pencil is in use. The actual drawing is the source
/// of truth, never the number or order of asynchronous delegate callbacks.
struct InkLedger {
    private(set) var sheet = UUID().uuidString.lowercased()
    private(set) var active = false
    private(set) var consumed = 0

    mutating func begin() { active = true }
    mutating func end() { active = false }

    mutating func take(count: Int) -> Range<Int> {
        let start = consumed
        // Some OS versions include the current stroke in the snapshot.
        consumed = max(consumed, count - (active ? 1 : 0))
        return start..<consumed
    }

    func canRetire(_ id: String, count: Int) -> Bool {
        id == sheet && !active && consumed == count
    }

    mutating func reset() { self = InkLedger() }
}

/// A local handoff to WebKit, independent of the server. Only immutable strokes
/// cross the worker boundary. Every line keeps its UUID until WebKit confirms it
/// has been accepted into the normal board journal.
@MainActor
final class InkDelivery {
    typealias Reply = @MainActor (String?) -> Void
    var submit: (([String: Any], @escaping Reply) -> Void)?
    var onIdle: (() -> Void)?
    var onFailure: (() -> Void)?
    private(set) var pending = 0

    private let worker = DispatchQueue(label: "space.shtrih.ink.curves", qos: .userInitiated)
    private var generation = 0
    private var ready = [(sheet: String, line: InkLine)]()
    private var sending = false
    private var retries = 0

    func add(_ stroke: PKStroke, brush: InkBrush, sheet: String) {
        let owner = generation
        pending += 1
        worker.async { [weak self] in
            let line = InkLine(stroke, brush: brush)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == owner else { return }
                guard let line else {
                    self.complete()
                    return
                }
                self.ready.append((sheet, line))
                self.pump()
            }
        }
    }

    private func pump() {
        guard !sending, let (sheet, line) = ready.first, let submit else { return }
        let owner = generation
        let value: [String: Any] = [
            "id": line.id, "points": line.points, "color": line.color, "width": line.width
        ]
        sending = true
        submit(["kind": "commit", "sheet": sheet, "line": value]) { [weak self] response in
            guard let self, self.generation == owner, self.ready.first?.line.id == line.id else { return }
            if response == "ok" {
                self.sending = false
                self.retries = 0
                self.ready.removeFirst()
                self.complete()
                // Yield to the next local input before draining a large backlog.
                DispatchQueue.main.async { [weak self] in self?.pump() }
            } else if response == "stale" || response == "invalid" {
                self.reset()
                self.onFailure?()
            } else {
                // A suspended WKWebView can miss a reply. Never resample or
                // allocate a new ID when retrying that same handoff.
                self.retries = min(5, self.retries + 1)
                let delay = 0.05 * Double(1 << self.retries)
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    guard let self, self.generation == owner else { return }
                    self.sending = false
                    self.pump()
                }
            }
        }
    }

    private func complete() {
        pending -= 1
        if pending == 0 { onIdle?() }
    }

    func reset() {
        generation += 1
        pending = 0
        ready.removeAll()
        sending = false
        retries = 0
    }
}
