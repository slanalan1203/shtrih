// Standalone macOS checks use Apple's real PencilKit data types and interpolation.
import Foundation
import CoreGraphics
import PencilKit

@main
struct InkCheck {
    @MainActor
    static func main() async throws {
        let lesson = UUID().uuidString.lowercased()
        let url = URL(string: "https://shtrih.space/room/\(lesson)/board")!
        let site = SchoolSite.home
        let session = UUID().uuidString.lowercased()
        var body: [String: Any] = [
            "version": 1, "kind": "layout", "lesson": lesson, "session": session, "revision": 1,
            "enabled": true, "color": "#212943", "width": 3, "pressure": true, "hover": true,
            "screen": [1024, 768], "frame": [20, 40, 904, 704],
            "holes": [[28, 140, 50, 440], [40, 44, 230, 60], [804, 50, 120, 144]],
            "view": [10, -5, 2]
        ]
        func decode(_ message: [String: Any]) -> InkLayout? {
            InkLayout.read(message, site: site, page: url)
        }
        let layout = decode(body)!
        precondition(layout.session == session && layout.lesson == lesson)
        precondition(InkLayout.read(body, site: site, page: URL(string: "https://other.invalid/room/\(lesson)")) == nil)
        precondition(InkLayout.read(body, site: site, page: URL(string: "https://shtrih.space/room/\(UUID().uuidString)")) == nil)
        precondition(InkLayout.read(body, site: site, page: site.url) == nil)
        for (k,v) in [("screen", [0,618] as Any), ("frame",[20,40,-4,700] as Any), ("view",[0,0,0] as Any),
                      ("holes", [[0,0,100]] as Any), ("version", 2 as Any), ("session", "a" as Any),
                      ("width",0 as Any), ("color","#050509" as Any), ("previewColor","red" as Any), ("revision",-1 as Any)] {
            var broken = body
            broken[k] = v
            precondition(decode(broken) == nil, k)
        }
        // Native viewport is twice the CSS size, and the board is zoomed in 2×.
        let placement = layout.placement(in: CGSize(width: 2048, height: 1536))!
        precondition(placement.frame == CGRect(x: 40, y: 80, width: 1808, height: 1408))
        precondition(placement.contains(CGPoint(x: 600, y: 800)))
        precondition(!placement.contains(CGPoint(x: 30, y: 380)))
        precondition(!placement.contains(CGPoint(x: 400, y: 50)))
        precondition(!placement.contains(CGPoint(x: 1630, y: 70)))
        precondition(!placement.contains(CGPoint(x: -1, y: 0)))
        precondition(layout.placement(in: .zero) == nil)
        precondition(placement.world(CGPoint(x: 52, y: 6)) == CGPoint(x: 8, y: 4))
        precondition(placement.css(CGPoint(x: 52, y: 6)) == CGPoint(x: 46, y: 43))
        let brush = InkBrush(layout, at: placement)
        precondition(brush.nativeWidth > 0 && brush.ink == .pen)
        let now = Date()
        func stroke(_ pts: [(CGFloat,CGFloat)], width: CGFloat = 12,
                    transform: CGAffineTransform = .identity) -> PKStroke {
            let input = pts.enumerated().map { i,p in
                PKStrokePoint(location: CGPoint(x:p.0,y:p.1), timeOffset: Double(i)/240,
                    size: CGSize(width:width, height:width), opacity:1, force:0.6,
                    azimuth:0, altitude:.pi/2)
            }
            return PKStroke(ink: PKInk(.pen), path: PKStrokePath(controlPoints:input,creationDate:now),transform:transform)
        }
        let x1 = stroke([(52,6),(92,46),(132,86)])
        // A pre-theme web page still works. A light preview on dark paper never
        // changes the color serialized for a classmate using light paper.
        precondition(brush.previewColor == brush.color)
        var dark = body
        dark["previewColor"] = "#eff4f1"
        let chalk = InkBrush(decode(dark)!, at: placement)
        precondition(chalk.previewColor == "#eff4f1")
        precondition(InkLine(x1, brush: chalk)?.color == "#212943")
        let x2 = stroke([(132,6),(52,86)])
        let dot = stroke([(60,14)])
        let curved = stroke([(50,6),(50,56),(70,75),(130,36)], transform:CGAffineTransform(translationX:2,y:0))
        let original = PKDrawing(strokes: [x1,x2,dot,curved])
        let recovered = try PKDrawing(data: original.dataRepresentation())
        precondition(recovered.strokes.count == 4)
        var ledger = InkLedger()
        let sheet = ledger.sheet
        // DrawingDidChange may precede the end, arrive after the next begin, or
        // report several new strokes together. Never reset on a stale callback.
        ledger.begin()
        precondition(ledger.take(count: 1).isEmpty)
        ledger.end()
        precondition(ledger.take(count: 0).isEmpty)
        ledger.begin()
        precondition(ledger.take(count: 2) == 0..<1)
        precondition(!ledger.canRetire(sheet, count:2))
        ledger.end()
        precondition(ledger.take(count: 4) == 1..<4)
        precondition(ledger.take(count: 4).isEmpty)
        precondition(!ledger.canRetire(sheet, count:5))
        precondition(!ledger.canRetire(UUID().uuidString, count:4))
        precondition(ledger.canRetire(sheet, count:4))
        ledger.reset()
        precondition(!ledger.canRetire(sheet, count:4))
        let lines = recovered.strokes.compactMap { InkLine($0, brush: brush) }
        precondition(lines.count == 4 && Set(lines.map(\.id)).count == lines.count)
        precondition(lines[0].points.first!.prefix(2).elementsEqual([8,4]))
        precondition(lines[0].points.last!.prefix(2).elementsEqual([28,24]))
        precondition(lines[1].points.first!.prefix(2).elementsEqual([28,4]))
        precondition(lines[1].points.last!.prefix(2).elementsEqual([8,24]))
        precondition(lines[2].points.count == 1 && lines[2].points[0].count == 3)
        precondition(lines[3].points.first!.prefix(2).elementsEqual([8,4]))
        precondition(lines[3].points.count > 4)
        precondition(lines[3].points.allSatisfy{ $0.count == 3 && (0...1).contains($0[2]) })
        let thin = InkLine(stroke([(52,6),(132,86)],width:4),brush:brush)!
        let thick = InkLine(stroke([(52,6),(132,86)],width:16),brush:brush)!
        precondition(thin.points[0][2] < thick.points[0][2])
        let tiny = InkLine(stroke([(52,6),(53,7)]),brush:brush)!
        // Interpolation can insert extra samples even between two very close points.
        precondition(tiny.points.count >= 2 && tiny.points.first != tiny.points.last)
        precondition(tiny.points.first!.prefix(2).elementsEqual([8,4]))
        precondition(tiny.points.last!.prefix(2).elementsEqual([8.3,4.3]))
        body["pressure"] = false
        let mono = InkBrush(decode(body)!,at:placement)
        precondition(mono.ink == .monoline)
        precondition(InkLine(x2,brush:mono)!.points.allSatisfy { $0.count == 2 })
        let drawing = PKDrawing(strokes: (0..<240).map { $0.isMultiple(of:2) ? x1 : x2 })
        var fast = InkLedger()
        var sent = 0
        for n in 1...drawing.strokes.count {
            fast.begin()
            for i in fast.take(count:n) { if InkLine(drawing.strokes[i], brush:brush) != nil {sent+=1} }
            fast.end()
            if n.isMultiple(of:3) {
                for i in fast.take(count:n) { if InkLine(drawing.strokes[i],brush:brush) != nil {sent+=1} }
            }
        }
        precondition(sent == 240)
        // Keep writing while the receiver is busy. Lose an acknowledgement,
        // verify stable IDs/order on retry, then change room during conversion.
        let delivery = InkDelivery()
        var received = [String]()
        var firstID = ""
        var stalled: (@MainActor (String?) -> Void)?
        var rejected = false
        delivery.onFailure = { rejected = true }
        delivery.submit = { packet, finish in
            precondition(packet["kind"] as? String == "commit" && packet["sheet"] as? String == sheet)
            let value = packet["line"] as! [String:Any]
            let id = value["id"] as! String
            if firstID.isEmpty {
                firstID = id
                stalled = finish
                return
            }
            if received.isEmpty { precondition(id == firstID) }
            let samples = value["points"] as! [[CGFloat]]
            precondition(samples.first![0] == (received.count.isMultiple(of:2) ? 8 : 28))
            received.append(id)
            finish("ok")
        }
        for item in drawing.strokes { delivery.add(item, brush: brush, sheet: sheet) }
        precondition(delivery.pending == 240)
        for _ in 0..<600 where stalled == nil { try await Task.sleep(nanoseconds:5_000_000) }
        precondition(stalled != nil && received.isEmpty && delivery.pending == 240)
        stalled?(nil)
        for _ in 0..<1000 where delivery.pending > 0 { try await Task.sleep(nanoseconds:5_000_000) }
        precondition(!rejected && delivery.pending == 0 && received.count == 240 && Set(received).count == 240)
        delivery.add(x1, brush:brush, sheet:sheet)
        delivery.reset()
        try await Task.sleep(nanoseconds:30_000_000)
        precondition(received.count == 240 && delivery.pending == 0)
        print("OK · очередь PencilKit, повтор того же штриха, смена урока, 240/240 по порядку")
        if let filename = CommandLine.arguments.dropFirst().first {
            let output = try JSONEncoder().encode(lines)
            try output.write(to: URL(fileURLWithPath:filename), options:.atomic)
        }
        print("OK · PencilKit · PKDrawing, координаты, маски интерфейса, ширина, точки, 240/240 штрихов")
    }
}
