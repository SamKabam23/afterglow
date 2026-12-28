import CryptoKit
import UIKit

struct Line: Codable { var start: Double, text: String }

enum Lyrics {
    static func parse(_ lrc: String) -> [Line] {
        let tag = /\[(\d+):(\d+(?:[.:]\d+)?)\]/
        var out: [Line] = []
        for l in lrc.split(whereSeparator: \.isNewline) {
            let tags = l.matches(of: tag); guard let last = tags.last else { continue }
            let text = l[last.range.upperBound...].trimmingCharacters(in: .whitespaces)
            for t in tags { out.append(Line(start: (Double(t.output.1) ?? 0) * 60 + (Double(t.output.2.replacingOccurrences(of: ":", with: ".")) ?? 0), text: text)) }
        }
        return out.sorted { $0.start < $1.start }
    }
    /// Lyrics already found are kept on the phone, so a song played before needs no connection.
    private static func saved(_ t: Track) -> URL {
        let dir = URL.cachesDirectory.appending(path: "lyrics"); try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: SHA256.hash(data: Data(t.id.utf8)).map { String(format: "%02x", $0) }.joined() + ".json")
    }
    static func fetch(_ t: Track, patience: Double = 8) async throws -> [Line] {
        let file = saved(t)
        if let d = try? Data(contentsOf: file), let l = try? JSONDecoder().decode([Line].self, from: d), !l.isEmpty { return l }
        let l = try await search(t, patience)
        // Must stay readable while the phone is locked.
        if !l.isEmpty, let d = try? JSONEncoder().encode(l) { try? d.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
        return l
    }
    /// Listed lengths are often wrong, or differ only by silence at the end. So when none match, lyrics are still
    /// trusted if most versions, and at least three, start and end their singing at the same moments, within this song.
    private static func agreed(_ all: [[Line]], _ duration: Double) -> [Line]? {
        let spans = all.map { l -> (Double, Double) in let sung = l.filter { !$0.text.isEmpty }; return (sung.first?.start ?? -9, sung.last?.start ?? 9e9) }
        func like(_ i: Int) -> Int { spans.filter { abs($0.0 - spans[i].0) < 0.7 && abs($0.1 - spans[i].1) < 0.7 }.count }
        guard let i = spans.indices.max(by: { like($0) < like($1) }), like(i) >= 3, like(i) * 2 > all.count,
              spans[i].0 >= 0, spans[i].1 < duration - 1, spans[i].1 > duration * 0.6 else { return nil }
        return all[i]
    }
    /// Empty when the song has no synced lyrics; throws when the service can't be reached.
    private static func search(_ t: Track, _ patience: Double) async throws -> [Line] {
        func get(_ path: String, _ q: [String: String]) async throws -> Any? {
            var c = URLComponents(string: "https://lrclib.net/api/" + path)!; c.queryItems = q.map { .init(name: $0, value: $1) }
            c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
            let (d, r) = try await URLSession.shared.data(for: URLRequest(url: c.url!, timeoutInterval: patience)), code = (r as? HTTPURLResponse)?.statusCode ?? 0
            if code == 404 { return nil }; guard code == 200 else { throw URLError(.badServerResponse) }
            return try JSONSerialization.jsonObject(with: d)
        }
        if let hit = try await get("get", ["artist_name": t.artist, "track_name": t.title, "album_name": t.album, "duration": String(Int(t.duration.rounded()))]) as? [String: Any],
           let s = hit["syncedLyrics"] as? String { return parse(s) }
        let clean = t.title.replacing(/\s*(\(|\[| - ).*$/, with: "")
        for title in clean.isEmpty || clean == t.title ? [t.title] : [t.title, clean] {
            let hits = (try await get("search", ["artist_name": t.artist, "track_name": title]) as? [[String: Any]] ?? [])
                .compactMap { h -> (Double, String)? in guard let s = h["syncedLyrics"] as? String, let d = h["duration"] as? Double else { return nil }; return (abs(d - t.duration), s) }
            if let best = hits.min(by: { $0.0 < $1.0 }), best.0 < 4 { return parse(best.1) }
            if let l = agreed(hits.map { parse($0.1) }, t.duration) { return l }
        }
        return []
    }
}

/// A cover small enough for the lock screen's 4 KB limit, and its two colours.
enum Cover {
    static func load(_ url: String) async -> (Data?, [Double], [Double])? {
        guard let u = URL(string: url), let (d, _) = try? await URLSession.shared.data(for: URLRequest(url: u, timeoutInterval: 8)), let img = UIImage(data: d)?.cgImage else { return nil }
        let (a, b) = colors(img)
        return (shrink(img), a, b)
    }
    private static func shrink(_ img: CGImage) -> Data? {
        let f = UIGraphicsImageRendererFormat(); f.scale = 1; f.opaque = true
        for n in [128.0, 112, 96, 80, 64, 48] {
            let small = UIGraphicsImageRenderer(size: .init(width: n, height: n), format: f).image { _ in UIImage(cgImage: img).draw(in: .init(x: 0, y: 0, width: n, height: n)) }
            for q in [0.5, 0.35] { if let d = small.jpegData(compressionQuality: q), d.count <= 1950 { return d } }
        }
        return nil
    }
    /// Same method as the page: two vivid, distinct colours.
    private static func colors(_ img: CGImage) -> ([Double], [Double]) {
        let n = 40, bins = 24; var px = [UInt8](repeating: 0, count: n * n * 4)
        px.withUnsafeMutableBytes { p in
            CGContext(data: p.baseAddress, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?.draw(img, in: .init(x: 0, y: 0, width: n, height: n))
        }
        var w = [Double](repeating: 0, count: bins), sat = w, bri = w
        for i in 0..<(n * n) {
            let r = Double(px[i * 4]) / 255, g = Double(px[i * 4 + 1]) / 255, b = Double(px[i * 4 + 2]) / 255, mx = max(r, g, b), df = mx - min(r, g, b)
            guard mx > 0.12, df > 0.06 else { continue }
            var h = mx == r ? (g - b) / df : mx == g ? 2 + (b - r) / df : 4 + (r - g) / df
            h = (h / 6 + 1).truncatingRemainder(dividingBy: 1)
            let s = df / mx, k = Int(h * Double(bins)) % bins, q = s * s * mx
            w[k] += q; sat[k] += s * q; bri[k] += mx * q
        }
        func rgb(_ h: Double, _ s: Double, _ v: Double) -> [Double] {
            [5.0, 3, 1].map { let k = ($0 + h * 6).truncatingRemainder(dividingBy: 6); return ((v - v * s * max(0, min(k, 4 - k, 1))) * 1000).rounded() / 1000 }
        }
        let a = w.indices.max { w[$0] < w[$1] }!
        guard w[a] > 1.5 else { return (rgb(0.6, 0.08, 0.95), rgb(0.62, 0.25, 0.45)) }
        func hsv(_ k: Int) -> (Double, Double, Double) { ((Double(k) + 0.5) / Double(bins), min(max(sat[k] / w[k] * 1.1, 0.35), 0.92), min(max(bri[k] / w[k] * 1.3, 0.75), 1)) }
        let far = w.indices.filter { let x = abs($0 - a); return min(x, bins - x) >= 3 }.max { w[$0] < w[$1] }!, c = hsv(a), f = hsv(far.self)
        return (rgb(c.0, c.1, c.2), w[far] > w[a] * 0.06 ? rgb(f.0, f.1, f.2) : rgb((c.0 + 0.09).truncatingRemainder(dividingBy: 1), c.1, c.2 * 0.55))
    }
}
