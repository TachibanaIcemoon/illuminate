import { afterEach, describe, expect, it, vi } from "vitest";
import { parseLibraryData, parsePreferences } from "../../electron/library-schema.js";
import { defaultPreferences } from "./models.js";
import {
  anonymizeFolderLabel,
  anonymizePath,
  anonymizeText,
  formatBlindReviewTerms,
  getBlindReviewState,
  parseBlindReviewTerms,
  setBlindReviewState,
  subscribeBlindReviewState,
} from "./anonymize.js";

afterEach(() => {
  setBlindReviewState({ enabled: false, customTerms: [] });
});

describe("competition blind-review anonymization (竞赛盲审脱敏模式)", () => {
  it("preserves generic student terms like 大学生 while scrubbing Chinese and English university names", () => {
    const enSchool = `${String.fromCharCode(70, 117, 100, 97, 110)} University`;

    expect(
      anonymizeText("全国大学生化学实验创新设计竞赛 · 大学生 · 通俗解释", {
        enabled: true,
      }),
    ).toBe("全国大学生化学实验创新设计竞赛 · 大学生 · 通俗解释");

    expect(anonymizeText("某某大学", { enabled: true })).toBe("[匿名高校]");
    expect(anonymizeText("某某大学化学系", { enabled: true })).toBe("[匿名高校]");
    expect(anonymizeText("某某大学智慧教学实验室", { enabled: true })).toBe(
      "[匿名高校]",
    );
    expect(
      anonymizeText("本实验在某某大学化学系完成数据采集", { enabled: true }),
    ).toBe("本实验在[匿名高校]完成数据采集");
    expect(anonymizeText(enSchool, { enabled: true })).toBe(
      "[Anonymous University]",
    );
    expect(
      anonymizeText(`Recorded at ${enSchool} Lab`, { enabled: true }),
    ).toBe("Recorded at [Anonymous University] Lab");
  });

  it("scrubs Windows, macOS, and Linux user home paths as well as non-user local machine paths", () => {
    expect(
      anonymizePath("C:\\Users\\alice\\Desktop\\实验数据\\2025.rar", {
        enabled: true,
      }),
    ).toBe("<USER_HOME>\\Desktop\\实验数据\\2025.rar");

    expect(
      anonymizePath("C:/Users/alice/Documents/photoreaction/run1.csv", {
        enabled: true,
      }),
    ).toBe("<USER_HOME>/Documents/photoreaction/run1.csv");

    expect(
      anonymizePath("/home/student/lab/run1", {
        enabled: true,
      }),
    ).toBe("<USER_HOME>/lab/run1");

    expect(
      anonymizePath("/Users/researcher/chem/batch_02", {
        enabled: true,
      }),
    ).toBe("<USER_HOME>/chem/batch_02");

    expect(
      anonymizePath("D:\\local_machine\\private_project\\2025_autumn", {
        enabled: true,
      }),
    ).toBe("<WORKSPACE>\\2025_autumn");
  });

  it("scrubs custom advisor, student, and device terms sorted longest-first without mangling chemical symbols", () => {
    const customTerms = ["张三", "张三课题组", "李四", "325B摄像头", "Li"];

    expect(
      anonymizeText("指导教师：张三（张三课题组），学生：李四，设备：325B摄像头", {
        enabled: true,
        customTerms,
      }),
    ).toBe("指导教师：[已脱敏]（[已脱敏]），学生：[已脱敏]，设备：[已脱敏]");

    expect(
      anonymizeText("还原剂 LiAlH4 与导师 Li 的对照记录", {
        enabled: true,
        customTerms,
      }),
    ).toBe("还原剂 LiAlH4 与导师 [已脱敏] 的对照记录");

    expect(
      anonymizePath("C:\\Users\\alice\\Desktop\\某某大学_张三_325B摄像头\\2025.rar", {
        enabled: true,
        customTerms,
      }),
    ).toBe("<USER_HOME>\\Desktop\\[匿名高校]_[已脱敏]_[已脱敏]\\2025.rar");
  });

  it("produces safe folder labels and falls back to 项目本地目录 when folder name is fully redacted", () => {
    expect(
      anonymizeFolderLabel("D:\\projects\\张三", {
        enabled: true,
        customTerms: ["张三"],
      }),
    ).toBe("项目本地目录");

    expect(
      anonymizeFolderLabel("C:\\Users\\alice\\Desktop\\某某大学光反应批次", {
        enabled: true,
      }),
    ).toBe("[匿名高校]光反应批次");

    expect(
      anonymizeFolderLabel("C:\\Users\\alice\\Desktop\\2025秋季光反应", {
        enabled: true,
      }),
    ).toBe("2025秋季光反应");
  });

  it("leaves all strings and paths 100% untouched when blind-review mode is disabled", () => {
    const rawText = "某某大学化学系 · 张三 · 325B摄像头";
    const rawWinPath = "C:\\Users\\alice\\Desktop\\实验数据\\2025.rar";
    const rawUnixPath = "/home/student/lab/run1";

    expect(anonymizeText(rawText)).toBe(rawText);
    expect(
      anonymizeText(rawText, {
        enabled: false,
        customTerms: ["张三", "325B摄像头"],
      }),
    ).toBe(rawText);
    expect(anonymizePath(rawWinPath)).toBe(rawWinPath);
    expect(anonymizePath(rawUnixPath, { enabled: false })).toBe(rawUnixPath);
    expect(anonymizeFolderLabel("D:\\projects\\张三", { enabled: false })).toBe(
      "张三",
    );
  });

  it("synchronizes reactive global state store and parses delimited custom terms cleanly", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeBlindReviewState(listener);

    const parsedTerms = parseBlindReviewTerms(
      "张三、李四, 325B摄像头\n王五；张三",
    );
    expect(parsedTerms).toEqual(["张三", "李四", "325B摄像头", "王五"]);
    expect(formatBlindReviewTerms(parsedTerms)).toBe(
      "张三、李四、325B摄像头、王五",
    );

    setBlindReviewState({ enabled: true, customTerms: parsedTerms });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getBlindReviewState()).toEqual({
      enabled: true,
      customTerms: ["张三", "李四", "325B摄像头", "王五"],
    });

    // Identical state update does not re-trigger subscribers
    const prevSnapshot = getBlindReviewState();
    setBlindReviewState({ enabled: true, customTerms: [...parsedTerms] });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getBlindReviewState()).toBe(prevSnapshot);

    // Implicit global state applies when options are omitted
    expect(anonymizePath("C:\\Users\\alice\\Desktop\\张三实验")).toBe(
      "<USER_HOME>\\Desktop\\[已脱敏]实验",
    );

    unsubscribe();
  });

  it("validates Preferences blindReviewMode and blindReviewTerms backward-compatibly in library-schema", () => {
    expect(parsePreferences(defaultPreferences)).toEqual(defaultPreferences);

    const withBlindReview = parsePreferences({
      ...defaultPreferences,
      blindReviewMode: true,
      blindReviewTerms: ["  张三  ", "", "325B摄像头"],
    });
    expect(withBlindReview.blindReviewMode).toBe(true);
    expect(withBlindReview.blindReviewTerms).toEqual(["张三", "325B摄像头"]);

    const library = parseLibraryData({
      version: 2,
      papers: [],
      preferences: withBlindReview,
      research: [],
      folders: [],
    });
    expect(library.preferences.blindReviewMode).toBe(true);
    expect(library.preferences.blindReviewTerms).toEqual([
      "张三",
      "325B摄像头",
    ]);
  });
});
