import { Badge, Text } from "@cloudflare/kumo";
import { isWeak, type Progress } from "./progress";

export function ProgressPanel({ progress }: { progress: Progress }) {
  const { role, level, topics } = progress;

  return (
    <aside
      aria-label="Your progress"
      className="order-first md:order-last shrink-0 max-h-48 md:max-h-none md:w-72 overflow-y-auto border-b md:border-b-0 md:border-l border-kumo-line bg-kumo-base p-4 space-y-4"
    >
      <div className="space-y-1">
        <Text size="sm" bold>
          Your progress
        </Text>
        <div>
          <Text size="xs" variant="secondary">
            {role
              ? `${role}${level ? ` · ${level}` : ""}`
              : "Tell the coach your target role"}
          </Text>
        </div>
      </div>

      {topics.length === 0 ? (
        <Text size="xs" variant="secondary">
          Answer a practice question and your topics will appear here.
        </Text>
      ) : (
        <ul className="space-y-3">
          {topics.map((t) => {
            const weak = isWeak(t);
            const percent = Math.round((t.correct / t.attempts) * 100);
            return (
              <li key={t.topic} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-kumo-default capitalize wrap-anywhere">
                    {t.topic}
                  </span>
                  {weak && <Badge variant="secondary">Weak</Badge>}
                </div>
                <div className="h-1.5 rounded-full bg-kumo-control overflow-hidden">
                  <div
                    className={`h-full rounded-full ${weak ? "bg-kumo-danger" : "bg-kumo-success"}`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
                <Text size="xs" variant="secondary">
                  {t.correct}/{t.attempts} correct
                </Text>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
