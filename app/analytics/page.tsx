import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowLeft, Banknote, CalendarCheck2, CalendarDays, ChartNoAxesCombined, Download, Orbit, Swords, Users,
} from "lucide-react";
import { readAdminSession } from "@/lib/admin-session";
import { attendanceGameBreakdown } from "@/lib/analytics/attendance";
import { exportHref, readFilters, reportDay, reportHref, type ReportTab } from "@/lib/analytics/filters";
import { readReport, type AnalyticsReport } from "@/lib/analytics/read-report";
import { revenueGameBreakdown } from "@/lib/analytics/revenue";
import { dayLabel, FilterBar } from "./report-ui";
import { AttendanceReport } from "./attendance-report";
import { PassReport } from "./pass-report";
import { RevenueReport } from "./revenue-report";
import { SignupsReport } from "./signups-report";
import { WheelReport } from "./wheel-report";
import styles from "./analytics.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Аналитика · Majestic", robots: { index: false, follow: false } };

const tabs = [
  { id: "pass", label: "Боевой пропуск", icon: Swords },
  { id: "wheel", label: "Колесо удачи", icon: Orbit },
  { id: "attendance", label: "Посещаемость", icon: Users },
  { id: "revenue", label: "Выручка", icon: Banknote },
  { id: "signups", label: "Записи и явка", icon: CalendarCheck2 },
] as const satisfies readonly { id: ReportTab; label: string; icon: typeof Swords }[];

function reportGames(report: AnalyticsReport | null): { id: string; label: string }[] {
  if (!report) return [];
  if (report.tab === "pass") {
    return report.games.map((game) => ({ id: new Date(game.game_start).toISOString(), label: game.game_title }));
  }
  if (report.tab === "attendance") {
    return attendanceGameBreakdown(report.entries).map(({ id, title }) => ({ id, label: title }));
  }
  if (report.tab === "revenue") {
    return revenueGameBreakdown(report.entries).map(({ id, title }) => ({ id, label: title }));
  }
  if (report.tab === "signups") {
    return report.events.map((event) => ({ id: new Date(event.game_start).toISOString(), label: event.game_title }));
  }
  return [];
}

function reportPlayerName(report: AnalyticsReport | null, playerId: string): string | undefined {
  if (!report || !playerId) return undefined;
  const rows = report.tab === "pass"
    ? [...report.progress, ...report.tasks, ...report.rewards]
    : report.tab === "wheel"
      ? [...report.draws, ...report.balances]
      : report.tab === "attendance"
        ? [...report.entries, ...report.lapsed]
        : report.tab === "revenue"
          ? report.entries
          : [...report.entries, ...report.cancellations];
  return rows.find((row) => row.account_id === playerId)?.player_name;
}

export default async function AnalyticsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await readAdminSession();
  if (session === "signed-out") redirect("/login?next=analytics");
  if (session !== "admin") notFound();

  const now = new Date();
  const today = reportDay(now);
  const filters = readFilters(await searchParams, today);
  const selectedTab = tabs.find((tab) => tab.id === filters.tab) ?? tabs[0];
  const report = await readReport(filters).catch((error) => {
    console.error("Could not load the club analytics report", error);
    return null;
  });
  const games = reportGames(report);
  const playerName = reportPlayerName(report, filters.player);

  return (
    <div className={styles.shell} data-tab={filters.tab}>
      <aside className={styles.sidebar}>
        <Link className={styles.brand} href="/analytics" prefetch={false}>
          <span><ChartNoAxesCombined size={21} /></span>
          <div><strong>Majestic</strong><small>Аналитика клуба</small></div>
        </Link>
        <nav className={styles.nav} aria-label="Отчёты">
          {tabs.map(({ id, label, icon: Icon }) => {
            const sameGame = id !== filters.tab && id !== "wheel" && id !== "signups" && filters.tab !== "signups";
            return (
              <Link key={id} prefetch={false} aria-current={filters.tab === id ? "page" : undefined}
                href={reportHref(filters, { tab: id, game: sameGame ? filters.game : "", item: "", reward: "" })}>
                <Icon size={18} /> {label}
              </Link>
            );
          })}
        </nav>
        <Link className={styles.back} href="/admin/settings" prefetch={false}><ArrowLeft size={17} /> Админ-панель</Link>
      </aside>
      <main className={styles.main}>
        <header className={styles.heading}>
          <div><h1>{selectedTab.label}</h1></div>
          <div className={styles.headingActions}>
            <div className={styles.period}><CalendarDays size={17} />{dayLabel(filters.from)} — {dayLabel(filters.to)} <small>МСК</small></div>
            <a className={styles.download} href={exportHref(filters)} title={`Скачать отчёт «${selectedTab.label}» за выбранный период в JSON`}>
              <Download size={16} aria-hidden="true" /> Скачать JSON
            </a>
          </div>
        </header>
        <FilterBar key={reportHref(filters)} filters={filters} today={today} games={games} playerName={playerName || undefined} />
        {report?.tab === "pass" ? <PassReport filters={filters} tasks={report.tasks} rewards={report.rewards} played={report.games} progress={report.progress} /> : null}
        {report?.tab === "wheel" ? <WheelReport filters={filters} draws={report.draws} stock={report.stock} balances={report.balances} spinGrants={report.spinGrants} priorDraws={report.priorDraws} /> : null}
        {report?.tab === "attendance" ? <AttendanceReport filters={filters} entries={report.entries} lapsed={report.lapsed} /> : null}
        {report?.tab === "revenue" ? <RevenueReport filters={filters} entries={report.entries} /> : null}
        {report?.tab === "signups" ? <SignupsReport filters={filters} events={report.events} entries={report.entries} cancellations={report.cancellations} nowMs={now.getTime()} /> : null}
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
