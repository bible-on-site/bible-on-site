import Foundation

/// Canonical target carried by every reader route. `unitID` is a perek ID in
/// the calendar reader and a division unit ID in the division readers.
/// Article and pasuk anchors currently have meaning only for calendar-reader
/// deep links; division readers retain the fields so one value can migrate
/// legacy route snapshots without a schema-version jump.
public struct ReaderTarget: Codable, Equatable, Sendable {
    public let unitID: Int
    public let articleID: Int?
    public let pasukNumber: Int?
    public let studyDateNumber: Int?

    public init(unitID: Int, articleID: Int? = nil, pasukNumber: Int? = nil, studyDateNumber: Int? = nil) {
        self.unitID = unitID
        self.articleID = articleID
        self.pasukNumber = pasukNumber
        self.studyDateNumber = studyDateNumber
    }

    public init(appLinkTarget: AppLinkTarget) {
        self.init(
            unitID: appLinkTarget.perekID,
            articleID: appLinkTarget.articleID,
            pasukNumber: appLinkTarget.pasukNumber
        )
    }

    public static func calendar(
        perekID: Int,
        articleID: Int? = nil,
        pasukNumber: Int? = nil,
        studyDateNumber: Int? = nil
    ) -> ReaderTarget {
        ReaderTarget(unitID: perekID, articleID: articleID, pasukNumber: pasukNumber, studyDateNumber: studyDateNumber)
    }

    private enum CodingKeys: String, CodingKey {
        case unitID
        case perekID
        case articleID
        case pasukNumber
        case studyDateNumber
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let decodedUnitID =
            try container.decodeIfPresent(Int.self, forKey: .unitID)
            ?? container.decodeIfPresent(Int.self, forKey: .perekID)
        guard let unitID = decodedUnitID else {
            throw DecodingError.keyNotFound(
                CodingKeys.unitID,
                DecodingError.Context(
                    codingPath: decoder.codingPath,
                    debugDescription: "Reader targets require a unitID or a legacy perekID"
                )
            )
        }
        self.init(
            unitID: unitID,
            articleID: try container.decodeIfPresent(Int.self, forKey: .articleID),
            pasukNumber: try container.decodeIfPresent(Int.self, forKey: .pasukNumber),
            studyDateNumber: try container.decodeIfPresent(Int.self, forKey: .studyDateNumber)
        )
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(unitID, forKey: .unitID)
        try container.encodeIfPresent(articleID, forKey: .articleID)
        try container.encodeIfPresent(pasukNumber, forKey: .pasukNumber)
        try container.encodeIfPresent(studyDateNumber, forKey: .studyDateNumber)
    }
}
