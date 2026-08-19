import { describe, it, expect, vi, afterEach } from "vitest";
import { Logger, LogLevel } from "../core/logger.js";

function captureStderr() {
  const writes: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
    writes.push(String(chunk));
    return true;
  });
  return { writes, spy, restore: () => spy.mockRestore() };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Logger — LogLevel enum", () => {
  it("defines levels in order", () => {
    expect(LogLevel.DEBUG).toBe(0);
    expect(LogLevel.INFO).toBe(1);
    expect(LogLevel.WARN).toBe(2);
    expect(LogLevel.ERROR).toBe(3);
  });
});

describe("Logger — level filtering", () => {
  it("filters messages below the set level", () => {
    const { writes, spy, restore } = captureStderr();
    const logger = new Logger(LogLevel.WARN);

    logger.debug("should not appear");
    logger.info("should not appear");
    logger.warn("warning message");
    logger.error("error message");

    expect(spy).toHaveBeenCalledTimes(2);
    expect(writes[0]).toContain("WARN");
    expect(writes[0]).toContain("warning message");
    expect(writes[1]).toContain("ERROR");
    expect(writes[1]).toContain("error message");
    restore();
  });

  it("DEBUG level allows all messages", () => {
    const { spy, restore } = captureStderr();
    const logger = new Logger(LogLevel.DEBUG);

    logger.debug("debug");
    logger.info("info");
    logger.warn("warn");
    logger.error("error");

    expect(spy).toHaveBeenCalledTimes(4);
    restore();
  });
});

describe("Logger — data serialization", () => {
  it("includes JSON data in log line", () => {
    const { writes, spy, restore } = captureStderr();
    const logger = new Logger(LogLevel.INFO);

    logger.info("test", { key: "value", num: 42 });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(writes[0]).toContain("test");
    expect(writes[0]).toContain('"key":"value"');
    restore();
  });

  it("does not append extra JSON when data is absent", () => {
    const { writes, restore } = captureStderr();
    const logger = new Logger(LogLevel.INFO);

    logger.info("plain message");

    const line = writes[0];
    expect(line).toContain("plain message");
    expect(line.trim().split(" ").pop()).toBe("message");
    restore();
  });
});

describe("Logger — environment variable LOG_LEVEL", () => {
  it("respects LOG_LEVEL env var", () => {
    const orig = process.env.LOG_LEVEL;
    process.env.LOG_LEVEL = "ERROR";

    const { writes, spy, restore } = captureStderr();
    const logger = new Logger();

    logger.info("should be filtered");
    logger.error("visible error");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(writes[0]).toContain("visible error");

    process.env.LOG_LEVEL = orig;
    restore();
  });
});

describe("Logger — setLevel", () => {
  it("changes log level at runtime", () => {
    const { spy, restore } = captureStderr();
    const logger = new Logger(LogLevel.WARN);

    logger.warn("should appear");
    logger.setLevel(LogLevel.ERROR);
    logger.warn("should be filtered after level change");
    logger.error("should appear after level change");

    expect(spy).toHaveBeenCalledTimes(2);
    restore();
  });
});
