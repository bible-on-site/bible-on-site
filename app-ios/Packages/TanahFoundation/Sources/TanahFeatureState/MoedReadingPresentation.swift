public enum MoedReadingPresentation {
    #if !os(Linux)
    public static func sections(
        for unit: MoedUnit,
        catalogService: PerekCatalogService,
        referenceResolver: ReadingReferenceResolver
    ) async throws -> [ReadingUnitTextSection] {
        let specs = sectionSpecs(for: unit)
        let perekIDs = ReadingRangeSlicing.distinctPerekIDs(for: specs.flatMap(\.ranges))
        var pesukimByPerek: [Int: [PerekPasuk]] = [:]
        for perekID in perekIDs {
            pesukimByPerek[perekID] = try await catalogService.pesukim(perekID: perekID)
        }
        var nextAnchor = 1
        return specs.map { spec in
            let section = ReadingUnitTextFactory.makeSection(
                spec: spec,
                pesukimByPerek: pesukimByPerek,
                referenceResolver: referenceResolver,
                startingAnchor: nextAnchor
            )
            nextAnchor += section.blocks.flatMap(\.rows).count
            return section
        }
    }

    #endif

    public static func articles(
        for unit: MoedUnit,
        snapshot: GetStarterOperation.StarterSnapshot?
    ) -> [GetStarterOperation.StarterArticle] {
        guard let snapshot else {
            return []
        }
        let articlesByID = Dictionary(snapshot.articles.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var seen = Set<Int>()
        return unit.articleIDs.compactMap { id in
            seen.insert(id).inserted ? articlesByID[id] : nil
        }
    }

    #if !os(Linux)
    private static func sectionSpecs(for unit: MoedUnit) -> [ReadingUnitSectionSpec] {
        unit.sections.map { section in
            ReadingUnitSectionSpec(
                key: "moed-\(section.id)",
                title: section.label,
                ranges: section.ranges.map { range in
                    ScriptureRange(
                        start: ScriptureCoordinate(perekID: range.perekIDStart, pasuk: range.pasukStart),
                        end: ScriptureCoordinate(perekID: range.perekIDEnd, pasuk: range.pasukEnd)
                    )
                }.filter(\.isValidCanonicalRange)
            )
        }
    }
    #endif
}
