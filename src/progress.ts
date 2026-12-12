// Shared by the server (which builds it) and the browser (which displays it).

export interface TopicStat {
  topic: string;
  attempts: number;
  correct: number;
}

export interface Progress {
  role?: string;
  level?: string;
  topics: TopicStat[];
}

/** A topic is weak when fewer than 60% of answers were correct. */
export function isWeak({ attempts, correct }: TopicStat): boolean {
  return correct / attempts < 0.6;
}
