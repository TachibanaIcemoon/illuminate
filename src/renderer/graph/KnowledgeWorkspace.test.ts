import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Paper } from "../../shared/models";
import {peekKnowledgeNetworkSelection,consumeKnowledgeNetworkSelection,requestKnowledgeNetworkSelection} from "../projects/types";
import { KnowledgeWorkspace } from "../components/KnowledgeWorkspace";

function paper(id: string, folderID?: string, concepts?: readonly string[]): Paper {
  return {
    id,
    filename: `${id}.pdf`,
    title: `论文 ${id}`,
    pageCount: 1,
    addedAt: 0,
    lastPage: 0,
    isFavorite: false,
    bookmarks: [],
    messages: [],
    notes: "",
    reports: {},
    ...(folderID ? { folderID } : {}),
    ...(concepts
      ? {
          analysis: {
            summary: "",
            concepts: concepts.map((name) => ({ name, definition: name })),
            model: "test",
            createdAt: 0,
            sourceTruncated: false,
          },
        }
      : {}),
  };
}

describe("KnowledgeWorkspace", () => {
  it("retains pending paper ids through render retries, avoiding stale consumption",()=>{
    const first=requestKnowledgeNetworkSelection({paperIDs:["one","one"],autoAnalyze:false});
    expect(peekKnowledgeNetworkSelection()?.paperIDs).toEqual(["one"]);
    expect(peekKnowledgeNetworkSelection()).toEqual(first);
    const second=requestKnowledgeNetworkSelection({paperIDs:["two"],autoAnalyze:false});
    expect(consumeKnowledgeNetworkSelection(first)).toBeUndefined();
    expect(peekKnowledgeNetworkSelection()).toEqual(second);
    expect(consumeKnowledgeNetworkSelection(second)).toEqual(second);
    expect(peekKnowledgeNetworkSelection()).toBeUndefined();
  });
  it("never falls back to all papers for a missing handoff",()=>{
    const handoff=requestKnowledgeNetworkSelection({paperIDs:["deleted"],mode:"concepts",autoAnalyze:false});
    try{
      const render=()=>renderToStaticMarkup(createElement(KnowledgeWorkspace,{
        papers:[paper("one"),paper("two")],folders:[],onOpenPaper:()=>{},
      }));
      expect(render()).toContain("0 / 2 篇");
      expect(render()).toContain("0 / 2 篇");
    }finally{consumeKnowledgeNetworkSelection(handoff);}
  });
  it("defaults to the full library and offers generation only for missing concepts", () => {
    const markup = renderToStaticMarkup(createElement(KnowledgeWorkspace, {
      papers: [paper("one", "folder", ["NMR"]), paper("two", "folder"), paper("three")],
      folders: [{ id: "folder", name: "谱学" }],
      onOpenPaper: () => undefined,
      onGenerateConcepts: async () => undefined,
      generationProgress: "1 / 2",
    }));

    expect(markup).toContain("3 / 3 篇");
    expect(markup).toContain("谱学");
    expect(markup).toContain("未归档");
    expect(markup).toContain("补全 2 篇");
    expect(markup).toContain("只处理当前勾选范围内缺少概念的论文");
    expect(markup).toContain("1 / 2");
  });
});
