import Foundation
import CoreGraphics

@main
struct PolicyChecks {
    static func main() {
        let site = SchoolSite.home
        precondition(site.label == "shtrih.space")
        let token = String(repeating: "A", count: 43)
        let invitation = SchoolSite("https://www.shtrih.space/invite/" + token)!
        precondition(invitation.origin == site.origin && !invitation.origin.absoluteString.contains(token))
        precondition(site.permits(invitation.url))
        for value in ["http://shtrih.space", "https://shtrih.space.evil.test", "https://example.net",
                      "https://shtrih.space:8080", "https://user@shtrih.space", "https://127.0.0.1:3443",
                      "https://192.168.10.8:80", "https://172.32.0.3:3443", "https://10.1.1.256:3443",
                      "https://u:pass@shtrih.space", "https://shtrih.space/%2e%2e",
                      "https://shtrih.space?site=other", "https://shtrih.space/invite/abc",
                      "file:///tmp/no", "javascript:alert(1)"] {
            precondition(SchoolSite(value) == nil, value)
        }
        let board = "https://shtrih.space/room/" + UUID().uuidString + "/board"
        precondition(SchoolSite(board)?.origin == site.origin)
        let lesson = String(board.dropLast("/board".count))
        let video = lesson + "?mode=call"
        precondition(SchoolSite(video)?.origin == site.origin)
        precondition(SchoolSite(video)?.url.absoluteString == video)
        precondition(site.lessonMode(URL(string: video)) == .call)
        precondition(SchoolSite(board + "?mode=call") == nil)
        precondition(SchoolSite(lesson + "?mode=call&next=other") == nil)
        precondition(SchoolSite(lesson + "?mode=unknown") == nil)
        precondition(SchoolSite("https://shtrih.space/login?mode=call") == nil)
        precondition(site.lessonMode(URL(string: lesson)) == .call)
        precondition(site.lessonMode(URL(string: board)) == .board)
        precondition(site.lessonMode(URL(string: board + "/other")) == nil)
        precondition(site.lessonMode(URL(string: board.replacingOccurrences(of: "shtrih.space", with: "example.net"))) == nil)
        precondition(site.lessonMode(URL(string: "https://shtrih.space/login?room=abc&board=1")) == nil)
        precondition(SchoolSite("https://shtrih.space/room/" + String(repeating: "-", count: 36)) == nil)
        precondition(SchoolSite(board + "/other") == nil)
        precondition(SchoolSite(board + "?next=other") == nil)
        let local = SchoolSite("https://192.168.10.3:3443")!
        precondition(local.permits(local.url))
        precondition(!site.permits(local.url))
        precondition(!local.permits(URL(string: "https://192.168.10.3:3444")))
        precondition(site.permitsDownload(URL(string: "blob:https://shtrih.space/board")))
        precondition(site.permitsDownload(URL(string: "https://shtrih.space/api/files/test")))
        precondition(!site.permitsDownload(URL(string: "blob:https://shtrih.space.bad/board")))
        let rect = CGRect(x: 0, y: 0, width: 1024, height: 700)
        let event = BoardShortcut.eraser.details(at: CGPoint(x: 512, y: 175), bounds: rect)
        precondition(event["action"] as? String == "eraser")
        precondition(event["x"] as? Double == 0.5 && event["y"] as? Double == 0.25)
        precondition(BoardShortcut.colors.details(at: nil, bounds: rect).count == 1)
        precondition(BoardShortcut.ink.details(at: CGPoint(x: -1, y: 2), bounds: rect).count == 1)
        print("OK · HTTPS, приглашения, изоляция адресов, экспорт и координаты Apple Pencil")
    }
}
