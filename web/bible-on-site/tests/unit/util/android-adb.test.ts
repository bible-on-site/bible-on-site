import {
	parseActiveDisplayId,
	parseDeviceState,
	parseDeviceStates,
	parseInputRotation,
	parseInputShown,
	parsePackageTask,
} from "../../util/playwright/android-adb";

describe("parseInputShown", () => {
	it("reads the platform IME visibility bit", () => {
		expect(
			parseInputShown(
				"Input Method State:\n  mRequestedShowExplicitly=false\n  mInputShown=true\n  mSystemReady=true\n",
			),
		).toBe(true);
		expect(parseInputShown("  mInputShown=false\r\n")).toBe(false);
	});

	it("rejects dumpsys output without the IME visibility bit", () => {
		expect(() => parseInputShown("Input Method State:")).toThrow("mInputShown");
	});
});

describe("parseInputRotation", () => {
	it("reads the active internal viewport rotation", () => {
		expect(
			parseInputRotation(
				"      Viewport INTERNAL: displayId=0, uniqueId=local:1, port=0, orientation=1, logicalFrame=[0, 0, 1600, 2560], physicalFrame=[0, 0, 1600, 2560], deviceSize=[1600, 2560], isActive=[1]\n" +
					"      Viewport INTERNAL: displayId=-1, uniqueId=, port=<none>, orientation=0, logicalFrame=[0, 0, 0, 0], physicalFrame=[0, 0, 0, 0], deviceSize=[0, 0], isActive=[0]\n",
			),
		).toBe(1);
	});

	it("falls back to the legacy surface orientation line", () => {
		expect(
			parseInputRotation("Touch display:\n  SurfaceOrientation: 3\n"),
		).toBe(3);
	});

	it("rejects dumpsys output without an active rotation", () => {
		expect(() => parseInputRotation("Viewport INTERNAL: displayId=0")).toThrow(
			"active display rotation",
		);
	});
});

describe("parseActiveDisplayId", () => {
	it("reads the active foldable cover display physical id", () => {
		expect(
			parseActiveDisplayId(
				"      Viewport INTERNAL: displayId=1, uniqueId=local:4619827259835644672, port=0, orientation=0, logicalFrame=[0, 0, 2076, 2152], physicalFrame=[0, 0, 2076, 2152], deviceSize=[2076, 2152], isActive=[0]\n" +
					"      Viewport INTERNAL: displayId=0, uniqueId=local:4619827551948147201, port=1, orientation=0, logicalFrame=[0, 0, 1080, 2424], physicalFrame=[0, 0, 1080, 2424], deviceSize=[1080, 2424], isActive=[1]\n",
			),
		).toBe("4619827551948147201");
	});

	it("rejects dumpsys output without an active internal display", () => {
		expect(() =>
			parseActiveDisplayId("Viewport INTERNAL: displayId=0"),
		).toThrow("active internal display");
	});
});

describe("parseDeviceStates", () => {
	it("reads the foldable states with their identifiers", () => {
		expect(
			parseDeviceStates(
				"Supported states: [\n" +
					"  DeviceState{identifier=0, name='CLOSED', app_accessible=true, cancel_when_requester_not_on_top=false},\n" +
					"  DeviceState{identifier=1, name='HALF_OPENED', app_accessible=true, cancel_when_requester_not_on_top=false},\n" +
					"  DeviceState{identifier=2, name='OPENED', app_accessible=true, cancel_when_requester_not_on_top=false},\n" +
					"]\n",
			),
		).toEqual([
			{ id: 0, name: "CLOSED" },
			{ id: 1, name: "HALF_OPENED" },
			{ id: 2, name: "OPENED" },
		]);
	});

	it("rejects output without named device states", () => {
		expect(() => parseDeviceStates("Supported states: []")).toThrow(
			"named states",
		);
	});
});

describe("parseDeviceState", () => {
	it("reads the committed named state", () => {
		expect(
			parseDeviceState(
				"Committed state: DeviceState{identifier=2, name='OPENED', app_accessible=true, cancel_when_requester_not_on_top=false}\n",
			),
		).toEqual({ id: 2, name: "OPENED" });
	});

	it("reads the legacy numeric state format", () => {
		expect(
			parseDeviceState(
				"Device state: 0\n----------------------\nBase state: 2\n",
			),
		).toEqual({ id: 0, name: "UNKNOWN" });
	});
});

describe("parsePackageTask", () => {
	const activities =
		"  * Task{104079b #253 type=standard A=10145:com.android.chrome U=0 visible=true visibleRequested=true mode=fullscreen translucent=false sz=1}\n" +
		"  * Task{a320d8b #254 type=standard A=1000:com.android.settings.root U=0 visible=true visibleRequested=true mode=multi-window translucent=false sz=1}\n";

	it("reads the package task id and windowing mode", () => {
		expect(parsePackageTask(activities, "com.android.chrome")).toEqual({
			taskId: 253,
			mode: "fullscreen",
		});
	});

	it("matches a task affinity that extends the package name", () => {
		expect(parsePackageTask(activities, "com.android.settings")).toEqual({
			taskId: 254,
			mode: "multi-window",
		});
	});

	it("matches a component task that does not report a package affinity", () => {
		expect(
			parsePackageTask(
				"  * Task{abc #77 type=standard I=com.android.chrome/com.google.android.apps.chrome.Main U=0 visible=true mode=fullscreen translucent=false sz=1}\n",
				"com.android.chrome",
			),
		).toEqual({ taskId: 77, mode: "fullscreen" });
	});

	it("rejects dumpsys output without the package task", () => {
		expect(() => parsePackageTask(activities, "com.example.missing")).toThrow(
			"com.example.missing",
		);
	});
});
