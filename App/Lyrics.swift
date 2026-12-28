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
        let dir = URL.cachesDirectory.appending(path: "lyrics2"); try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: SHA256.hash(data: Data(t.id.utf8)).map { String(format: "%02x", $0) }.joined() + ".json")
    }
    static func fetch(_ t: Track, patience: Double = 8) async throws -> [Line] {
        let file = saved(t)
        if let d = try? Data(contentsOf: file), let l = try? JSONDecoder().decode([Line].self, from: d), !l.isEmpty { return l }
        let (l, sure) = try await search(t, patience)
        // Must stay readable while the phone is locked.
        if sure, !l.isEmpty, let d = try? JSONEncoder().encode(l) { try? d.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
        return l
    }
    /// Empty when no lyrics exist; throws when the services can't be reached.
    private static func search(_ t: Track, _ patience: Double) async throws -> ([Line], sure: Bool) {
        switch await LyricFinder.find(title: t.title, artist: t.artists.isEmpty ? t.artist : t.artists, album: t.album, duration: t.duration, patience: min(patience, 20), last: patience > 25) {
        case .found(let s, let note): return (parse(s), note == nil)
        case .none: return ([], false)
        case .failed: throw URLError(.cannotLoadFromNetwork)
        }
    }
}

/// Finds the best lyrics there are for a song. The Mac and iPhone apps carry the same copy; the page has it in lyrics.js.
/// Properly timed lyrics come first, then ones timed for another version, then plain words spread over the song.
enum LyricFinder {
    enum Result { case found(String, note: String?), none(instrumental: Bool), failed }
    struct Hit: Decodable { var id: Int?, trackName: String?, artistName: String?, duration: Double?, instrumental: Bool?, plainLyrics: String?, syncedLyrics: String? }
    static let off = "Timing may be slightly off for this version", guessed = "Only plain lyrics exist, so the timing is estimated"

    static func plain(_ s: String) -> String {
        String(s.replacingOccurrences(of: "&", with: "and").folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil).filter { $0.isLetter || $0.isNumber })
    }
    /// The title without "(feat. ...)", "- Remastered 2011" and the like.
    static func clean(_ s: String) -> String {
        let c = s.replacingOccurrences(of: #"\s*(\(|\[| - | feat\.? | ft\.? ).*$"#, with: "", options: [.regularExpression, .caseInsensitive]); return c.isEmpty ? s : c
    }
    /// Words that mark a recording with different timing.
    static func kind(_ s: String) -> Set<String> {
        let words = Set(s.lowercased().split { !$0.isLetter }.map(String.init))
        return words.intersection(["live", "remix", "mix", "acoustic", "instrumental", "karaoke", "demo", "sped", "slowed", "nightcore", "unplugged", "reprise"])
    }
    static func isSong(_ h: Hit, _ title: String, _ artist: String) -> Bool {
        guard let ht = h.trackName, let ha = h.artistName else { return false }
        guard plain(ht) == plain(title) || plain(clean(ht)) == plain(clean(title)) else { return false }
        let a = plain(ha), all = plain(artist), first = plain(artist.components(separatedBy: ", ")[0])
        return a == all || a == first || (first.count > 2 && a.contains(first)) || (a.count > 2 && all.contains(a))
    }
    static func timed(_ s: String) -> [(Double, String)] {
        let re = try! NSRegularExpression(pattern: #"\[(\d+):(\d+(?:[.:]\d+)?)\]"#); var out: [(Double, String)] = []
        for l in s.components(separatedBy: .newlines) {
            let ns = l as NSString, ms = re.matches(in: l, range: NSRange(location: 0, length: ns.length)); guard let last = ms.last else { continue }
            let text = ns.substring(from: last.range.upperBound).trimmingCharacters(in: .whitespaces)
            for m in ms { out.append(((Double(ns.substring(with: m.range(at: 1))) ?? 0) * 60 + (Double(ns.substring(with: m.range(at: 2)).replacingOccurrences(of: ":", with: ".")) ?? 0), text)) }
        }
        return out.sorted { $0.0 < $1.0 }
    }
    static func write(_ l: [(Double, String)]) -> String { l.map { String(format: "[%02d:%05.2f]", Int($0.0) / 60, $0.0 - Double(Int($0.0) / 60 * 60)) + $0.1 }.joined(separator: "\n") }
    static func sung(_ s: String) -> [(Double, String)] { timed(s).filter { $0.1.contains { $0.isLetter || $0.isNumber } } }

    /// Listed lengths are often wrong, or differ only by silence at the end. So when none match, lyrics are still fully
    /// trusted if most versions, and at least three, start and end their singing at the same moments, within this song.
    static func agreed(_ all: [String], _ duration: Double) -> String? {
        let spans = all.map { s -> (Double, Double) in let l = sung(s); return (l.first?.0 ?? -9, l.last?.0 ?? 9e9) }
        func like(_ i: Int) -> Int { spans.filter { abs($0.0 - spans[i].0) < 0.7 && abs($0.1 - spans[i].1) < 0.7 }.count }
        guard let i = spans.indices.max(by: { like($0) < like($1) }), like(i) >= 3, like(i) * 2 > all.count, spans[i].0 >= 0, spans[i].1 < duration - 1, spans[i].1 > duration * 0.6 else { return nil }
        return all[i]
    }
    /// Spreads untimed words over the song: longer lines get more time, and gaps between verses get a pause.
    static func spread(_ text: String, _ duration: Double) -> String? {
        var rows: [(String, Double)] = [], gap = 0.0
        for raw in text.components(separatedBy: .newlines) {
            let l = raw.trimmingCharacters(in: .whitespaces)
            if l.isEmpty { gap = rows.isEmpty ? 0 : 14; continue }
            if l.hasPrefix("["), l.hasSuffix("]") { continue }
            guard l.contains(where: { $0.isLetter || $0.isNumber }) else { continue }
            if gap > 0 { rows[rows.count - 1].1 += gap; gap = 0 }
            rows.append((l, Double(l.count) + 12))
        }
        guard rows.count > 1, duration > 20 else { return nil }
        let from = min(duration * 0.08, 15), total = rows.reduce(0) { $0 + $1.1 }; var at = from
        return write(rows.map { r in defer { at += r.1 / total * (duration * 0.95 - from) }; return (at, r.0) })
    }

    /// `last`: no more tries are coming, so settle for less even if a service couldn't be reached.
    static func find(title: String, artist: String, album: String, duration: Double, patience: Double, last: Bool) async -> Result {
        var failed = false
        func get<T: Decodable>(_ url: String, _ q: [String: String], _ type: T.Type) async -> T? {
            var c = URLComponents(string: url)!; if !q.isEmpty { c.queryItems = q.map { URLQueryItem(name: $0.key, value: $0.value) } }
            c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")    // servers read a bare + as a space
            var r = URLRequest(url: c.url!, timeoutInterval: patience); r.setValue("Afterglow/1.0", forHTTPHeaderField: "User-Agent")
            guard let (d, resp) = try? await URLSession.shared.data(for: r), let code = (resp as? HTTPURLResponse)?.statusCode else { failed = true; return nil }
            if code != 200 { if code != 404 { failed = true }; return nil }
            return try? JSONDecoder().decode(T.self, from: d)
        }
        let api = "https://lrclib.net/api/", first = artist.components(separatedBy: ", ")[0], short = clean(title), mine = kind(title)
        var hits: [Hit] = []
        if let h = await get(api + "get", ["artist_name": first, "track_name": title, "album_name": album, "duration": String(Int(duration.rounded()))], Hit.self) {
            if let s = h.syncedLyrics, !sung(s).isEmpty { return .found(s, note: nil) }; hits.append(h)
        }
        var asks = [["artist_name": first, "track_name": title], ["artist_name": first, "track_name": short], ["q": first + " " + short]]
        if artist != first { asks.insert(["artist_name": artist, "track_name": title], at: 1) }
        var asked = Set<[String: String]>()
        for q in asks where asked.insert(q).inserted {
            let new = (await get(api + "search", q, [Hit].self) ?? []).filter { h in isSong(h, title, artist) && !hits.contains { $0.id == h.id } }; hits += new
            let same = hits.filter { $0.syncedLyrics.map { !sung($0).isEmpty } == true && kind($0.trackName ?? "") == mine }
            if let b = same.min(by: { abs(($0.duration ?? 0) - duration) < abs(($1.duration ?? 0) - duration) }), abs((b.duration ?? 0) - duration) < 4 { return .found(b.syncedLyrics!, note: nil) }
            if let a = agreed(same.compactMap(\.syncedLyrics), duration) { return .found(a, note: nil) }
        }
        if failed && !last { return .failed }
        func cost(_ h: Hit) -> Double {
            let end = sung(h.syncedLyrics!).last?.0 ?? 9e9
            return abs((h.duration ?? 0) - duration) + (end > duration ? 30 : 0) + (kind(h.trackName ?? "") == mine ? 0 : 60)
        }
        if let b = hits.filter({ $0.syncedLyrics.map { !sung($0).isEmpty } == true }).min(by: { cost($0) < cost($1) }), let s = b.syncedLyrics {
            // Sped-up and slowed versions are the same song at another speed.
            if let d = b.duration, d > 20, !mine.isDisjoint(with: ["sped", "slowed", "nightcore"]), kind(b.trackName ?? "").isDisjoint(with: ["sped", "slowed", "nightcore"]) {
                return .found(write(timed(s).map { ($0.0 * duration / d, $0.1) }), note: off)
            }
            return .found(s, note: off)
        }
        if let p = hits.compactMap(\.plainLyrics).first(where: { $0.count > 20 }), let s = spread(p, duration) { return .found(s, note: guessed) }
        if hits.contains(where: { $0.instrumental == true }) || mine.contains("instrumental") { return .none(instrumental: true) }
        struct Words: Decodable { var lyrics: String? }
        let safe = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_.~"))
        if let a = first.addingPercentEncoding(withAllowedCharacters: safe), let t = short.addingPercentEncoding(withAllowedCharacters: safe),
           let w = await get("https://api.lyrics.ovh/v1/\(a)/\(t)", [:], Words.self)?.lyrics, let s = spread(w, duration) { return .found(s, note: guessed) }
        return failed ? .failed : .none(instrumental: false)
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
