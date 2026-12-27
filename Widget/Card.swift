import ActivityKit
import SwiftUI
import WidgetKit

@main struct AfterglowWidgets: WidgetBundle { var body: some Widget { LyricsCard() } }

typealias Song = LyricsActivity.ContentState
extension Song {
    var a: Color { Color(red: c1[0], green: c1[1], blue: c1[2]) }
    var b: Color { Color(red: c2[0], green: c2[1], blue: c2[2]) }
    var cover: Image? { art.flatMap(UIImage.init(data:)).map(Image.init(uiImage:)) }
}

struct LyricsCard: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LyricsActivity.self) { context in
            LockCard(s: context.state).activityBackgroundTint(.black).activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Artwork(s: s).frame(width: 52, height: 52) }
                DynamicIslandExpandedRegion(.trailing) { Buttons(s: s).padding(.top, 6) }
                DynamicIslandExpandedRegion(.bottom) { Lyric(s: s, size: 16).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 4) }
            } compactLeading: { Artwork(s: s).frame(width: 24, height: 24) }
            compactTrailing: { Image(systemName: "waveform").foregroundStyle(s.a).symbolEffect(.bounce, value: s.beat) }
            minimal: { Image(systemName: "waveform").foregroundStyle(s.a) }
            .keylineTint(s.a)
        }
    }
}

struct LockCard: View {
    let s: Song
    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 14) {
                Artwork(s: s).frame(width: 74, height: 74)
                Lyric(s: s, size: 18).frame(maxWidth: .infinity, minHeight: 74, alignment: .leading)
            }
            Progress(s: s)
            HStack(spacing: 8) {
                (Text(s.title).fontWeight(.semibold) + Text(s.artist.isEmpty ? "" : "  " + s.artist).foregroundStyle(.white.opacity(0.6)))
                    .font(.system(size: 13)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                Buttons(s: s)
            }
        }
        .padding(.horizontal, 18).padding(.top, 14).padding(.bottom, 8)
        .foregroundStyle(.white)
        .background { Glow(s: s) }
    }
}

/// The edge glow: a border in the album's colours that turns a little with every line.
struct Glow: View {
    let s: Song
    @Environment(\.isLuminanceReduced) private var dimmed
    var body: some View {
        let ring = AngularGradient(colors: [s.a, s.b, s.a, s.b, s.a], center: .center, angle: .degrees(Double(s.beat) * 50))
        ZStack {
            RadialGradient(colors: [s.a.opacity(0.34), .clear], center: .init(x: 0.1, y: 0.2), startRadius: 0, endRadius: 210)
            RadialGradient(colors: [s.b.opacity(0.28), .clear], center: .init(x: 0.95, y: 0.9), startRadius: 0, endRadius: 220)
            ContainerRelativeShape().stroke(ring, lineWidth: 16).blur(radius: 11).opacity(0.85)
            ContainerRelativeShape().strokeBorder(ring, lineWidth: 2.5)
        }
        .opacity(s.playing ? (dimmed ? 0.5 : 1) : 0.35)
        .animation(.easeInOut(duration: 1.8), value: s.beat)
    }
}

/// Up to three lines. Each lights up from left to right while it is sung, driven by the system's own clock.
struct Lyric: View {
    let s: Song, size: CGFloat
    var body: some View {
        VStack(alignment: .leading, spacing: size * 0.22) {
            if s.lines.isEmpty { Text(s.message).font(.system(size: size * 1.1, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.7) }
            else { ForEach(s.lines, id: \.self) { line($0) } }
        }
        .id(s.lines).transition(.blurReplace)
        .animation(.smooth(duration: 0.45), value: s.lines)
        .shadow(color: s.a.opacity(0.55), radius: 7)
    }
    /// One size for all three lines, set by the longest, so a long line doesn't end up tiny beside big ones.
    var even: CGFloat { min(size, max(size * 0.76, size * 29 / CGFloat(max(s.lines.map(\.text.count).max() ?? 1, 1)))) }
    func words(_ l: Sung) -> some View { Text(l.text).font(.system(size: even, weight: .semibold)).tracking(-0.3).lineLimit(1).minimumScaleFactor(0.55) }
    @ViewBuilder func line(_ l: Sung) -> some View {
        let bright = LinearGradient(colors: [.white, Color(red: 0.78, green: 0.82, blue: 0.92)], startPoint: .top, endPoint: .bottom)
        if s.playing {
            words(l).foregroundStyle(.white.opacity(0.36)).overlay {
                words(l).foregroundStyle(bright).mask {
                    ProgressView(timerInterval: s.start.addingTimeInterval(l.from)...s.start.addingTimeInterval(max(l.to, l.from + 0.2)), countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                        .progressViewStyle(.linear).tint(.white).scaleEffect(x: 1.02, y: 14)
                }
            }
        } else { words(l).foregroundStyle(bright).opacity(l.from <= s.paused ? 1 : 0.36) }
    }
}

struct Progress: View {
    let s: Song
    var body: some View {
        Group {
            if s.playing { ProgressView(timerInterval: s.start...s.start.addingTimeInterval(max(s.length, 1)), countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() }) }
            else { ProgressView(value: min(max(s.paused / max(s.length, 1), 0), 1)) }
        }.tint(.white).frame(height: 4)
    }
}

struct Buttons: View {
    let s: Song
    var body: some View {
        HStack(spacing: 2) {
            button(.previous, "backward.fill", 14, "Previous song")
            button(.toggle, s.playing ? "pause.fill" : "play.fill", 19, s.playing ? "Pause" : "Play")
            button(.next, "forward.fill", 14, "Next song")
        }
    }
    func button(_ c: Control, _ icon: String, _ size: CGFloat, _ label: String) -> some View {
        Button(intent: ControlIntent(c)) { Image(systemName: icon).font(.system(size: size)).frame(width: 38, height: 32).contentShape(Rectangle()) }
            .buttonStyle(.plain).foregroundStyle(.white).accessibilityLabel(label)
    }
}

struct Artwork: View {
    let s: Song
    var body: some View {
        GeometryReader { g in
            let d = min(g.size.width, g.size.height)
            Group {
                switch s.style {
                case 1: Vinyl(s: s, d: d)
                case 2: Waves(s: s)
                default: cover.clipShape(RoundedRectangle(cornerRadius: d * 0.16)).shadow(color: s.a.opacity(0.6), radius: d * 0.1)
                }
            }.frame(width: d, height: d)
        }
    }
    @ViewBuilder var cover: some View {
        if let c = s.cover { c.resizable().interpolation(.high).scaledToFill() }
        else { LinearGradient(colors: [s.a, s.b], startPoint: .topLeading, endPoint: .bottomTrailing).overlay(Image(systemName: "music.note").foregroundStyle(.white)) }
    }
}

struct Vinyl: View {
    let s: Song, d: CGFloat
    var body: some View {
        ZStack {
            Circle().fill(Color(white: 0.05))
            ForEach(0..<6, id: \.self) { i in Circle().stroke(.white.opacity(0.09), lineWidth: 0.5).padding(d * (0.04 + CGFloat(i) * 0.04)) }
            Circle().fill(AngularGradient(colors: [.clear, s.a.opacity(0.45), .clear, .clear, s.b.opacity(0.45), .clear], center: .center)).padding(1)
            Artwork(s: s).cover.frame(width: d * 0.46, height: d * 0.46).clipShape(Circle())
                .rotationEffect(.degrees(Double(s.beat) * 140)).animation(.easeInOut(duration: 1.9), value: s.beat)
            Circle().fill(.black).frame(width: d * 0.05)
            Circle().stroke(.white.opacity(0.25), lineWidth: 0.7)
        }.shadow(color: s.a.opacity(0.7), radius: d * 0.1)
    }
}

struct Waves: View {
    let s: Song
    var body: some View {
        ZStack {
            ForEach(0..<4, id: \.self) { i in
                Wave(phase: Double(s.beat) * 2.4 + Double(i) * 1.3, height: s.playing ? 0.24 + 0.13 * abs(sin(Double(s.beat * 3 + i))) : 0.05, turns: 1.5 + Double(i) * 0.5)
                    .stroke(i % 2 == 0 ? s.a : s.b, style: .init(lineWidth: 2, lineCap: .round)).shadow(color: i % 2 == 0 ? s.a : s.b, radius: 4)
            }
        }.animation(.easeInOut(duration: 1.9), value: s.beat)
    }
}
struct Wave: Shape {
    var phase: Double, height: Double, turns: Double
    var animatableData: AnimatablePair<Double, Double> { get { .init(phase, height) } set { phase = newValue.first; height = newValue.second } }
    func path(in r: CGRect) -> Path {
        var p = Path()
        for i in 0...40 {
            let x = Double(i) / 40, c = x * 2 - 1, y = 0.5 + height * pow(1 - c * c, 1.4) * sin(x * turns * 2 * .pi + phase)
            let q = CGPoint(x: r.minX + r.width * x, y: r.minY + r.height * y)
            if i == 0 { p.move(to: q) } else { p.addLine(to: q) }
        }
        return p
    }
}
