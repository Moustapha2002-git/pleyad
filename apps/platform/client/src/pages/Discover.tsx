import { useState } from "react";
import { BookOpen, Clock, Search, Signal } from "lucide-react";
import { Link } from "wouter";
import { trpc } from "../lib/trpc";
import { useT } from "../lib/i18n";
import { Card, ListSkeleton, PageHeader, ProgressBar, TextInput, cn } from "../components/ui";

const LEVEL_KEY: Record<string, string> = {
  beginner: "catalog.levelBeginner",
  intermediate: "catalog.levelIntermediate",
  advanced: "catalog.levelAdvanced",
};

export default function Discover() {
  const { t } = useT();
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const categories = trpc.catalog.categories.useQuery();
  const courses = trpc.catalog.courses.useQuery({
    categorySlug: category ?? undefined,
    search: search.trim() || undefined,
  });

  const duration = (mins: number | null) => {
    if (!mins) return null;
    return mins >= 60 ? t("catalog.hours", { n: Math.round(mins / 60) }) : t("catalog.minutes", { n: mins });
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("catalog.title")} subtitle={t("catalog.subtitle")} />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" />
        <TextInput
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("catalog.searchPlaceholder")}
          className="pl-9"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setCategory(null)}
          className={cn(
            "rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
            category === null
              ? "border-navy-900 bg-navy-900 text-white"
              : "border-gray-200 text-ink/70 hover:border-navy/40",
          )}
        >
          {t("catalog.all")}
        </button>
        {(categories.data ?? []).map((c) => (
          <button
            key={c.id}
            onClick={() => setCategory(c.slug)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
              category === c.slug
                ? "border-navy-900 bg-navy-900 text-white"
                : "border-gray-200 text-ink/70 hover:border-navy/40",
            )}
          >
            {c.name}
          </button>
        ))}
      </div>

      {courses.isLoading ? (
        <ListSkeleton rows={4} />
      ) : (courses.data?.length ?? 0) === 0 ? (
        <Card className="p-8 text-center text-sm text-ink/50">{t("catalog.empty")}</Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {courses.data!.map((c) => (
            <Link key={c.id} to={`/courses/${c.publicId}`}>
              <Card className="flex h-full flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-pop)]">
                <div className="flex h-24 items-center justify-center bg-gradient-to-br from-navy-800 to-navy-950 text-white/70">
                  <BookOpen className="h-8 w-8" />
                </div>
                <div className="flex flex-1 flex-col gap-2 p-4">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-ink/45">
                    {[c.category, c.level ? t(LEVEL_KEY[c.level] ?? "") : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  <div className="font-semibold leading-snug text-navy-900">{c.title}</div>
                  <div className="mt-auto flex items-center gap-3 pt-1 text-xs text-ink/50">
                    <span className="inline-flex items-center gap-1">
                      <Signal className="h-3.5 w-3.5" />
                      {c.lessonCount === 1
                        ? t("catalog.lessonOne", { n: c.lessonCount })
                        : t("catalog.lessons", { n: c.lessonCount })}
                    </span>
                    {duration(c.estimatedMinutes) && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" /> {duration(c.estimatedMinutes)}
                      </span>
                    )}
                  </div>
                  {c.enrolled && (
                    <div className="flex items-center gap-2 pt-1">
                      <ProgressBar value={c.progress} className="flex-1" />
                      <span className="text-xs font-semibold text-navy-900">{c.progress}%</span>
                    </div>
                  )}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
