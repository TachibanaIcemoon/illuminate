import type { IconName } from "../components/Icon";

export interface Lesson {
  id: string;
  title: string;
  entry: string;
  command?: string;
  intro: string;
  steps: [string, string, string, ...string[]];
  result: string;
  tip?: string;
  example?: string;
  image?: string;
  keywords?: string;
}

export interface Chapter {
  title: string;
  icon: IconName;
  lessons: Lesson[];
}

export function filterLessons(chapters: Chapter[], category: string, query: string) {
  const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/).filter(Boolean);
  const inHeading = (chapter: Chapter) => terms.some((term) =>
    chapter.title.toLowerCase().includes(term) ||
    chapter.lessons.some(({ command }) => command === "/" + term));
  return chapters
    .filter((chapter) => !category || chapter.title === category)
    .map((chapter) => ({
      ...chapter,
      lessons: chapter.lessons.filter((lesson) => {
        const text = [
          chapter.title, lesson.title, lesson.entry, lesson.command, lesson.intro,
          ...lesson.steps, lesson.result, lesson.tip, lesson.example, lesson.keywords,
        ].join(" ").normalize("NFKC").toLowerCase();
        return terms.every((term) => term.startsWith("/")
          ? lesson.command?.startsWith(term)
          : text.includes(term));
      }),
    }))
    .filter((chapter) => chapter.lessons.length > 0)
    // Keep the steps of a workflow together, ahead of incidental mentions in examples.
    .sort((a, b) => Number(inHeading(b)) - Number(inHeading(a)));
}
