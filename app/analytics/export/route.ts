import { readAdminSession } from "@/lib/admin-session";
import { buildAnalyticsExport } from "@/lib/analytics/export-data";
import { readExportPeriod, reportTabs } from "@/lib/analytics/filters";
import { readExportActivity } from "@/lib/analytics/read-report";

export const dynamic = "force-dynamic";
const noCache = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const session = await readAdminSession();
  if (session !== "admin") {
    return Response.json({ error: "Выгрузка доступна администратору." }, {
      status: session === "signed-out" ? 401 : 403,
      headers: noCache,
    });
  }

  const params = new URL(request.url).searchParams;
  const tab = reportTabs.find((id) => id === params.get("tab"));
  if (!tab) {
    return Response.json({ error: "Выберите вкладку аналитики." }, { status: 400, headers: noCache });
  }
  const period = readExportPeriod(params);
  if (!period) {
    return Response.json({ error: "Укажите даты начала и окончания периода." }, { status: 400, headers: noCache });
  }

  try {
    const activity = await readExportActivity(tab, period);
    const data = buildAnalyticsExport(period, activity, new Date().toISOString());
    const filename = `majestic-analytics-${tab}-${period.from}--${period.to}.json`;
    return new Response(JSON.stringify(data), {
      headers: {
        ...noCache,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Could not export club analytics", error);
    return Response.json({ error: "Не удалось подготовить выгрузку. Попробуйте ещё раз." }, {
      status: 503,
      headers: noCache,
    });
  }
}
