import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CalendarDays, ChartNoAxesCombined, Download, Orbit, Swords } from "lucide-react";
import { readAdminSession } from "@/lib/admin-session";
import { exportHref, readFilters, reportDay, reportHref, type ReportTab } from "@/lib/analytics/filters";
import { readReport } from "@/lib/analytics/read-report";
import { dayLabel, FilterBar } from "./report-ui";
import { PassReport } from "./pass-report";
import { WheelReport } from "./wheel-report";
import styles from "./analytics.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Аналитика · Majestic", robots: { index: false, follow: false } };

const tabs = [
  { id: "pass", label: "Боевой пропуск", icon: Swords },
  { id: "wheel", label: "Колесо удачи", icon: Orbit },
] as const satisfies readonly { id: ReportTab; label: string; icon: typeof Swords }[];

export default async function AnalyticsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await readAdminSession();
  if (session === "signed-out") redirect("/login?next=analytics");
  if (session !== "admin") notFound();

  const today = reportDay(new Date());
  const filters = readFilters(await searchParams, today);
  const selectedTab = filters.tab === "pass" ? tabs[0] : tabs[1];
  const report = await readReport(filters).catch((error) => {
    console.error("Could not load the club analytics report", error);
    return null;
  });
  const games = report?.tab === "pass" ? report.games.map((game) => ({
    id: new Date(game.game_start).toISOString(),
    label: game.game_title,
  })) : [];
  const playerName = filters.player && (report?.tab === "pass" ? [...report.progress, ...report.tasks] : report?.draws)
    ?.find((row) => row.account_id === filters.player)?.player_name;

  return (
    <div className={styles.shell} data-tab={filters.tab}>
      <aside className={styles.sidebar}>
        <Link className={styles.brand} href="/analytics" prefetch={false}>
          <span><ChartNoAxesCombined size={21} /></span>
          <div><strong>Majestic</strong><small>Аналитика клуба</small></div>
        </Link>
        <nav className={styles.nav} aria-label="Отчёты">
          {tabs.map(({ id, label, icon: Icon }) => (
            <Link key={id} prefetch={false} aria-current={filters.tab === id ? "page" : undefined}
              href={reportHref(filters, { tab: id, game: "", item: "" })}>
              <Icon size={18} /> {label}
            </Link>
          ))}
        </nav>
        <Link className={styles.back} href="/admin/settings" prefetch={false}><ArrowLeft size={17} /> Админ-панель</Link>
      </aside>
      <main className={styles.main}>
        <header className={styles.heading}>
          <div><h1>{selectedTab.label}</h1></div>
          <div className={styles.headingActions}>
            <div className={styles.period}><CalendarDays size={17} />{dayLabel(filters.from)} — {dayLabel(filters.to)} <small>МСК</small></div>
            <a className={styles.download} href={exportHref(filters)} title="Скачать обе вкладки за выбранный период в JSON">
              <Download size={16} aria-hidden="true" /> Скачать данные
            </a>
          </div>
        </header>
        <FilterBar key={reportHref(filters)} filters={filters} today={today} games={games} playerName={playerName || undefined} />
        {report?.tab === "pass" ? <PassReport filters={filters} tasks={report.tasks} rewards={report.rewards} played={report.games} progress={report.progress} /> : null}
        {report?.tab === "wheel" ? <WheelReport filters={filters} draws={report.draws} stock={report.stock} /> : null}
        {report ? null : (
          <section className={styles.panel} role="status">
            <div className={styles.emptyTable}>
              <h2>Отчёт временно недоступен</h2>
              <p>Проверьте, применена ли миграция аналитики, и обновите страницу.</p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
