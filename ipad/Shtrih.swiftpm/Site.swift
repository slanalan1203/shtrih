import Foundation
import CoreGraphics

/// A one-time invite link can be opened, but is never written to user preferences.
struct SchoolSite: Equatable {
    static let home = SchoolSite("https://shtrih.space")!
    let url: URL
    let origin: URL
    let label: String

    init?(_ value: String) {
        let raw = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard raw.count <= 512, !raw.contains("\\"), !raw.contains("%"),
              var parts = URLComponents(string: raw),
              parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.fragment == nil else { return nil }

        if ["shtrih.space", "www.shtrih.space"].contains(host), (parts.port ?? 443) == 443 {
            parts.host = "shtrih.space"
            parts.port = nil
        } else {
            guard Self.onLAN(host), let port = parts.port, (1024...65535).contains(port) else { return nil }
        }
        let path = parts.path
        // Only a call-capable lesson URL accepts the optional video-only layout.
        guard parts.query == nil || (parts.query == "mode=call" && Self.lessonPath(path) == .call)
        else { return nil }
        guard ["", "/", "/login", "/register"].contains(path)
                || path.range(of: "^/invite/[a-zA-Z0-9_-]{43}$", options: .regularExpression) != nil
                || Self.lessonPath(path) != nil
        else { return nil }
        parts.scheme = "https"
        guard let address = parts.url, let name = parts.host else { return nil }
        url = address
        parts.path = ""
        parts.query = nil
        guard let base = parts.url else { return nil }
        origin = base
        label = name + (parts.port.map { ":\($0)" } ?? "")
    }

    private static func onLAN(_ host: String) -> Bool {
        let fields = host.split(separator: ".", omittingEmptySubsequences: false)
        let bytes = fields.compactMap { UInt8($0) }
        guard fields.count == 4, bytes.count == 4,
              bytes.map({ String($0) }).joined(separator: ".") == host else { return false }
        return bytes[0] == 10 || (bytes[0] == 192 && bytes[1] == 168) ||
            (bytes[0] == 172 && (16...31).contains(bytes[1]))
    }

    func permits(_ destination: URL?) -> Bool {
        guard let dest = destination, dest.scheme?.lowercased() == "https",
              dest.user == nil, dest.password == nil else { return false }
        return dest.host?.lowercased() == origin.host?.lowercased() && (dest.port ?? 443) == (origin.port ?? 443)
    }

    enum LessonMode { case call, board }

    private static func lessonPath(_ path: String) -> LessonMode? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        guard (parts.count == 3 || parts.count == 4), parts[0].isEmpty,
              parts[1] == "room", UUID(uuidString: String(parts[2])) != nil else { return nil }
        if parts.count == 3 { return .call }
        return parts[3] == "board" ? .board : nil
    }

    func lessonMode(_ destination: URL?) -> LessonMode? {
        guard let destination, permits(destination) else { return nil }
        return Self.lessonPath(destination.path)
    }

    func permitsDownload(_ target: URL?) -> Bool {
        guard let target else { return false }
        if target.scheme == "blob" {
            return target.absoluteString.hasPrefix("blob:" + origin.absoluteString + "/")
        }
        return permits(target) && target.path.hasPrefix("/api/files/")
    }
}

enum BoardShortcut: String {
    case eraser, previous, colors, tools, ink

    func details(at point: CGPoint?, bounds: CGRect) -> [String: Any] {
        var info: [String: Any] = ["action": rawValue]
        if let point, bounds.width > 0, bounds.height > 0, bounds.contains(point) {
            info["x"] = Double((point.x - bounds.minX) / bounds.width)
            info["y"] = Double((point.y - bounds.minY) / bounds.height)
        }
        return info
    }
}
