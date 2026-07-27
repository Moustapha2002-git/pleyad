import { ArrowLeft, Award, Check, Clock, ExternalLink, PlayCircle, Signal } from "lucide-react";
import { Link } from "wouter";
import { trpc } from "../lib/trpc";
import { useT } from "../lib/i18n";
import { useToast } from "../components/Toast";
import { Button, Card, ProgressBar, Spinner, cn } from "../components/ui";

const LEVEL_KEY: Record<string, string> = {
  beginner: "catalog.levelBeginner",
  intermediate: "catalog.levelIntermediate",
  advanced: "catalog.levelAdvanced",
};

export default function CoursePage({ publicId }: { publicId: string }) {
  const { t } = useT();
  const toast = useToast();
  const utils = trpc.useUtils();
  const course = trpc.catalog.course.useQuery({ publicId });

  const refresh = () => {
    utils.catalog.course.invalidate({ publicId });
    utils.catalog.courses.invalidate();
  };
  const enroll = trpc.catalog.enroll.useMutation({
    onSuccess: () => {
      refresh();
      toast.success(t("catalog.enrolledToast"));
    },
    onError: (e) => toast.error(e.message),
  });
  const unenroll = trpc.catalog.unenroll.useMutation({ onSuccess: refresh });
  const setProgress = trpc.catalog.setLessonProgress.useMutation({ onSuccess: refresh });

  if (course.isLoading) return <Spinner label={t("common.loading")} />;
  if (!course.data) return <p className="text-ink/50">{t("catalog.notFound")}</p>;
  const c = course.data;

  const duration =
    c.estimatedMinutes && c.estimatedMinutes >= 60
      ? t("catalog.hours", { n: Math.round(c.estimatedMinutes / 60) })
      : c.estimatedMinutes
        ? t("catalog.minutes", { n: c.estimatedMinutes })
        : null;

  // Group lessons by their section ("module").
  const modules: { section: string; lessons: typeof c.lessons }[] = [];
  for (const l of c.lessons) {
    const key = l.section ?? "";
    let m = modules.find((x) => x.section === key);
    if (!m) {
      m = { section: key, lessons: [] };
      modules.push(m);
    }
    m.lessons.push(l);
  }

  return (
    <div className="space-y-6">
      <Link
        to="/discover"
        className="inline-flex items-center gap-1 text-sm text-navy/60 transition hover:text-navy"
      >
        <ArrowLeft className="h-4 w-4" /> {t("catalog.back")}
      </Link>

      <div>
        <div className="text-[11px] font-medium uppercase tracking-wide text-ink/45">
          {[c.category, c.level ? t(LEVEL_KEY[c.level] ?? "") : null].filter(Boolean).join(" · ")}
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-navy-900">{c.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-ink/55">
          <span className="inline-flex items-center gap-1.5">
            <Signal className="h-4 w-4" />
            {c.lessonCount === 1
              ? t("catalog.lessonOne", { n: c.lessonCount })
              : t("catalog.lessons", { n: c.lessonCount })}
          </span>
          {duration && (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-4 w-4" /> {duration}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-gold">
            <Award className="h-4 w-4" /> {t("catalog.certificate")}
          </span>
        </div>
      </div>

      {c.enrolled ? (
        <Card className="flex items-center gap-3 p-4">
          <ProgressBar value={c.progress} className="flex-1" />
          <span className="text-sm font-semibold text-navy-900">{c.progress}%</span>
        </Card>
      ) : (
        <Button
          icon={PlayCircle}
          onClick={() => enroll.mutate({ collectionId: c.id })}
          disabled={enroll.isPending}
        >
          {enroll.isPending ? t("catalog.enrolling") : t("catalog.startLearning")}
        </Button>
      )}

      {c.description && (
        <Card className="p-6">
          <h2 className="mb-2 text-base font-semibold text-navy-900">{t("catalog.aboutCourse")}</h2>
          <p className="whitespace-pre-line text-sm leading-relaxed text-ink/70">{c.description}</p>
        </Card>
      )}

      <div>
        <h2 className="mb-3 text-base font-semibold text-navy-900">{t("catalog.courseContent")}</h2>
        <div className="space-y-4">
          {modules.map((m, mi) => (
            <div key={mi}>
              {m.section && (
                <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink/45">
                  {m.section}
                </div>
              )}
              <Card className="divide-y divide-gray-100">
                {m.lessons.map((l) => (
                  <div key={l.itemId} className="flex items-center gap-3 p-3.5">
                    <button
                      disabled={!c.enrolled || setProgress.isPending}
                      onClick={() =>
                        setProgress.mutate({
                          collectionId: c.id,
                          resourceId: l.resourceId,
                          progress: l.done ? 0 : 100,
                        })
                      }
                      aria-label={l.done ? t("catalog.done") : t("catalog.markDone")}
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition",
                        l.done
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : "border-gray-300 text-transparent enabled:hover:border-navy/50 disabled:opacity-50",
                      )}
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-sm",
                        l.done ? "text-ink/45 line-through" : "text-navy-900",
                      )}
                    >
                      {l.title}
                    </span>
                    {l.url && (
                      <a
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-navy/70 transition hover:bg-gray-50"
                      >
                        {t("catalog.open")} <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </Card>
            </div>
          ))}
        </div>
      </div>

      {c.enrolled && (
        <button
          onClick={() => unenroll.mutate({ collectionId: c.id })}
          className="text-xs font-medium text-ink/45 transition hover:text-red-600"
        >
          {t("catalog.unenroll")}
        </button>
      )}
    </div>
  );
}
