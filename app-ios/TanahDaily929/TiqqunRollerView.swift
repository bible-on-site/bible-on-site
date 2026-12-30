import SwiftUI

/// What holds the scroll. Named by the object rather than by community: the
/// upright case is a Mizrahi and Yemenite custom, while other Sephardi
/// communities read from bare rollers as Ashkenazim do.
enum TiqqunCasing: String, CaseIterable, Identifiable {
    case rollers
    case tik

    var id: String { rawValue }

    var label: String {
        switch self {
        case .rollers: return "עצי חיים"
        case .tik: return "תיק"
        }
    }

    func topHeight(isCompact: Bool) -> CGFloat {
        switch self {
        case .rollers: return isCompact ? 36 : 52
        case .tik: return 92
        }
    }

    func bottomHeight(isCompact: Bool) -> CGFloat {
        switch self {
        case .rollers: return isCompact ? 36 : 52
        case .tik: return 20
        }
    }
}

/// A roll of the scroll with what carries it. Pressing it rolls the parchment
/// one column.
struct TiqqunRollerView: View {
    let casing: TiqqunCasing
    /// Share of the whole scroll wound on this roller, 0 to 1.
    let share: Double
    let isCompact: Bool
    let rollHeight: CGFloat
    let parchment: Color
    let label: String
    let action: () -> Void

    static func width(casing: TiqqunCasing, share: Double, isCompact: Bool) -> CGFloat {
        // A roll's thickness grows with the root of the length wound on it.
        let wound = CGFloat(max(share, 0).squareRoot())
        let shell: CGFloat = casing == .tik ? (isCompact ? 5 : 18) : 3
        let growth: CGFloat = isCompact ? (casing == .tik ? 10 : 14) : 44
        return (isCompact ? 12 : 24) + growth * wound + shell * 2
    }

    private var shell: CGFloat { casing == .tik ? (isCompact ? 5 : 18) : 3 }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 0) {
                top.frame(height: casing.topHeight(isCompact: isCompact))
                roll.frame(height: rollHeight)
                bottom.frame(height: casing.bottomHeight(isCompact: isCompact))
            }
            .frame(width: Self.width(casing: casing, share: share, isCompact: isCompact))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var roll: some View {
        ZStack {
            if casing == .tik {
                Self.silver
                Self.lining.padding(.horizontal, isCompact ? 2 : 5)
            }
            ZStack {
                parchment
                LinearGradient(
                    stops: [
                        .init(color: Self.shade, location: 0),
                        .init(color: .clear, location: 0.38),
                        .init(color: .white.opacity(0.45), location: 0.5),
                        .init(color: .clear, location: 0.64),
                        .init(color: Self.shade, location: 1)
                    ],
                    startPoint: .leading, endPoint: .trailing)
            }
            .padding(.horizontal, shell)
        }
    }

    @ViewBuilder private var top: some View {
        switch casing {
        case .rollers:
            VStack(spacing: 0) {
                handle
                disc
            }
        case .tik:
            VStack(spacing: 0) {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [.white, Self.gray(176), Self.gray(108)], center: .center, startRadius: 0,
                            endRadius: isCompact ? 7 : 11)
                    )
                    .frame(width: isCompact ? 13 : 22, height: isCompact ? 13 : 22)
                Self.silver.frame(width: 5)
                TiqqunDome().fill(Self.silver).frame(height: 40)
                Self.silver
                    .overlay(Self.gray(83).frame(height: 2))
                    .frame(height: 14)
            }
        }
    }

    @ViewBuilder private var bottom: some View {
        switch casing {
        case .rollers:
            VStack(spacing: 0) {
                disc
                handle
            }
        case .tik:
            Self.silver.overlay(Self.gray(83).frame(height: 2))
        }
    }

    private var handle: some View {
        Self.wood.frame(width: isCompact ? 10 : 16)
    }

    private var disc: some View {
        Self.wood
            .clipShape(RoundedRectangle(cornerRadius: 3))
            .frame(height: isCompact ? 9 : 12)
    }

    private static let shade = Color(red: 48 / 255, green: 28 / 255, blue: 6 / 255).opacity(0.62)
    private static let lining = Color(red: 107 / 255, green: 20 / 255, blue: 35 / 255)

    private static func gray(_ value: Double) -> Color {
        Color(red: value / 255, green: (value + 5) / 255, blue: (value + 14) / 255)
    }

    private static let silver = LinearGradient(
        colors: [gray(111), gray(223), gray(154), gray(241), gray(139), gray(92)],
        startPoint: .leading, endPoint: .trailing)

    private static let wood = LinearGradient(
        colors: [
            Color(red: 61 / 255, green: 33 / 255, blue: 12 / 255),
            Color(red: 138 / 255, green: 84 / 255, blue: 38 / 255),
            Color(red: 196 / 255, green: 138 / 255, blue: 78 / 255),
            Color(red: 138 / 255, green: 84 / 255, blue: 38 / 255),
            Color(red: 61 / 255, green: 33 / 255, blue: 12 / 255)
        ],
        startPoint: .leading, endPoint: .trailing)
}

private struct TiqqunDome: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.addCurve(
            to: CGPoint(x: rect.midX, y: rect.minY),
            control1: CGPoint(x: rect.minX, y: rect.midY),
            control2: CGPoint(x: rect.midX - rect.width * 0.28, y: rect.minY))
        path.addCurve(
            to: CGPoint(x: rect.maxX, y: rect.maxY),
            control1: CGPoint(x: rect.midX + rect.width * 0.28, y: rect.minY),
            control2: CGPoint(x: rect.maxX, y: rect.midY))
        path.closeSubpath()
        return path
    }
}
