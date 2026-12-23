import Foundation
import TanahFoundation
import XCTest

final class SQLiteDatabaseTests: XCTestCase {
    func testSQLiteRejectsMultipleStatementsInsteadOfDroppingTheTail() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("multi-statement.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)

        do {
            try await database.execute("CREATE TABLE first_probe (id INTEGER); CREATE TABLE second_probe (id INTEGER)")
            XCTFail("Expected a multi-statement input error")
        } catch let error as SQLiteDatabaseError {
            XCTAssertEqual(error, .multipleStatementsUnsupported)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        let tables = try await database.query("SELECT name FROM sqlite_master WHERE type = 'table'")
        await database.close()

        XCTAssertEqual(tables.count, 0)
    }

    func testSQLiteExecutesParameterizedQueriesAndPreservesValueTypes() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("types.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)

        try await database.execute(
            "CREATE TABLE value_probe (id INTEGER PRIMARY KEY, label TEXT, optional_text TEXT, "
                + "weight REAL, payload BLOB)"
        )
        try await database.execute(
            "INSERT INTO value_probe VALUES (?, ?, ?, ?, ?)",
            parameters: [
                .integer(7),
                .text("שלום"),
                .null,
                .double(1.5),
                .blob(Data([0, 1, 2, 255]))
            ]
        )

        let rows = try await database.query("SELECT * FROM value_probe WHERE id = ?", parameters: [.integer(7)])
        await database.close()

        let row = try XCTUnwrap(rows.first)
        XCTAssertEqual(row["id"], .integer(7))
        XCTAssertEqual(row["label"], .text("שלום"))
        XCTAssertEqual(row["optional_text"], .null)
        XCTAssertEqual(row["weight"], .double(1.5))
        XCTAssertEqual(row["payload"], .blob(Data([0, 1, 2, 255])))
    }

    func testSQLiteRejectsInvalidUTF8TextInsteadOfLossyDecoding() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("invalid-text.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)
        try await database.execute("CREATE TABLE invalid_text_probe (label TEXT)")
        try await database.execute("INSERT INTO invalid_text_probe VALUES (CAST(x'ff' AS TEXT))")

        do {
            _ = try await database.query("SELECT label FROM invalid_text_probe")
            XCTFail("Expected invalid UTF-8 text to fail the query")
        } catch let error as SQLiteDatabaseError {
            XCTAssertEqual(error, .invalidTextEncoding(column: "label"))
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        await database.close()
    }

    func testSQLitePreservesLeadingByteOrderMarkScalarInText() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("leading-ufeff.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)
        let text = "\u{FEFF}שלום"
        try await database.execute("CREATE TABLE leading_ufeff_probe (label TEXT)")
        try await database.execute("INSERT INTO leading_ufeff_probe VALUES (?)", parameters: [.text(text)])

        let rows = try await database.query("SELECT label FROM leading_ufeff_probe")
        await database.close()

        XCTAssertEqual(rows.first?["label"], .text(text))
    }

    func testSQLiteConvertsUTF16StoredTextToExactUTF8Scalars() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("utf16-text.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)
        let text = "\u{FEFF}שלום"
        try await database.execute("PRAGMA encoding = 'UTF-16le'")
        try await database.execute("CREATE TABLE utf16_text_probe (label TEXT)")
        try await database.execute("INSERT INTO utf16_text_probe VALUES (?)", parameters: [.text(text)])

        let rows = try await database.query("SELECT label FROM utf16_text_probe")
        await database.close()

        XCTAssertEqual(rows.first?["label"], .text(text))
    }

    func testBundledSQLiteOpensReadOnlyAndQueriesTheContractShape() async throws {
        let fixture = try AdoptionFixture()
        try await fixture.writeContractSQLitePackage()

        let connection = try await fixture.database().database()
        let rows = try await connection.query(
            "SELECT s.id AS segment_id, s.perek_id AS perek_id, s.pasuk_id AS pasuk_id, "
                + "s.segment_type AS segment_type, v.value AS value, o.qri_ktiv_offset AS qri_ktiv_offset "
                + "FROM tanah_pasuk_segment s " + "LEFT JOIN tanah_pasuk_segment_value v ON v.id = s.id "
                + "LEFT JOIN tanah_pasuk_segment_qri_ktiv_offset o ON o.id = s.id "
                + "WHERE s.perek_id = ? ORDER BY s.pasuk_id, s.id",
            parameters: [.integer(1)]
        )

        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0]["segment_type"], .text("qri"))
        XCTAssertEqual(rows[0]["value"], .text("טקסט בדיקה"))
        XCTAssertEqual(rows[0]["qri_ktiv_offset"], .integer(3))
        XCTAssertEqual(rows[1]["segment_type"], .text("ptuha"))
        XCTAssertEqual(rows[1]["qri_ktiv_offset"], .null)

        do {
            try await connection.execute("CREATE TABLE write_probe (id INTEGER)")
            XCTFail("Expected the adopted database connection to be read-only")
        } catch let error as SQLiteDatabaseError {
            switch error {
            case .prepareFailed, .stepFailed:
                break
            default:
                XCTFail("Unexpected SQLite error: \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testBundledDatabaseConcurrentConnectionsShareOneRefreshAndConnection() async throws {
        let fixture = try AdoptionFixture()
        try await fixture.writeContractSQLitePackage()
        let bundledDatabase = try fixture.database()

        async let first = bundledDatabase.database()
        async let second = bundledDatabase.database()
        let connections = try await (first, second)

        XCTAssertTrue(connections.0 === connections.1)
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

}
