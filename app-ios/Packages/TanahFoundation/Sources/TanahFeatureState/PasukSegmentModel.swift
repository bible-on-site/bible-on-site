import Foundation

public enum TanahPasukSegmentType: String, Codable, Equatable, Sendable {
    case ktiv
    case qri
    case ptuha
    case stuma
}

/// One canonical segment row in SQLite id order. Index zero is the first row
/// of the pasuk and includes ktiv, qri and parasha-break marker rows; reading
/// division segment bounds use exactly these positions.
public struct TanahPasukSegment: Codable, Equatable, Sendable {
    public let type: TanahPasukSegmentType
    public let value: String
    public let pairedOffset: Int?

    public init(type: TanahPasukSegmentType, value: String = "", pairedOffset: Int? = nil) {
        self.type = type
        self.value = value
        self.pairedOffset = pairedOffset
    }
}

public struct SegmentedPerekPasuk: Equatable, Identifiable, Sendable {
    public let number: Int
    public let segments: [TanahPasukSegment]

    public init(number: Int, segments: [TanahPasukSegment]) {
        self.number = number
        self.segments = segments
    }

    public var id: Int {
        number
    }
}
