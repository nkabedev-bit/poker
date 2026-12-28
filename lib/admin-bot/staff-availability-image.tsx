import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";

export type StaffAvailabilityStatus = "answered" | "withdrawn" | "pending" | "unknown";

export type StaffScheduleRow = {
  telegramId: number;
  name: string;
  status: StaffAvailabilityStatus;
  selectedDays: number[];
};

export type StaffScheduleData = {
  weekOf: string;
  datesRange: string;
  days: readonly { short: string; full: string; date: string; isoDate?: string }[];
  rows: StaffScheduleRow[];
  answeredCount: number;
  totalCount: number;
};

let fontsPromise: Promise<{ regular: ArrayBuffer; bold: ArrayBuffer }> | null = null;

async function loadFonts() {
  if (!fontsPromise) {
    const fontsDir = path.join(process.cwd(), "public", "fonts");
    fontsPromise = Promise.all([
      readFile(path.join(fontsDir, "Ubuntu-Regular.ttf")),
      readFile(path.join(fontsDir, "Ubuntu-Bold.ttf")),
    ]).then(([regular, bold]) => ({
      regular: regular.buffer.slice(regular.byteOffset, regular.byteOffset + regular.byteLength),
      bold: bold.buffer.slice(bold.byteOffset, bold.byteOffset + bold.byteLength),
    }));
  }
  return fontsPromise;
}

function statusSublabel(status: StaffAvailabilityStatus) {
  if (status === "pending") return "не ответил";
  if (status === "withdrawn") return "снял отметки";
  if (status === "unknown") return "нет данных";
  return null;
}

export async function renderStaffAvailabilityImage(schedule: StaffScheduleData): Promise<Uint8Array> {
  const { regular, bold } = await loadFonts();

  const rowHeight = 60;
  const headerBlockHeight = 92;
  const tableHeaderHeight = 66;
  const totalsRowHeight = 58;
  const paddingY = 64;
  const width = Math.max(920, 304 + schedule.days.length * 96);
  const height = paddingY + headerBlockHeight + tableHeaderHeight + schedule.rows.length * rowHeight + totalsRowHeight + 16;

  const dayTotals = schedule.days.map((_, dayIndex) =>
    schedule.rows.filter((row) => row.status === "answered" && row.selectedDays.includes(dayIndex)).length,
  );
  const allAnswered = schedule.answeredCount >= schedule.totalCount;

  const response = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#F1F5F9",
          padding: "32px",
          fontFamily: "Ubuntu",
          color: "#0F172A",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            backgroundColor: "#FFFFFF",
            borderRadius: "20px",
            border: "1px solid #E2E8F0",
            overflow: "hidden",
            width: "100%",
          }}
        >
          {/* Header */}
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "24px 28px",
              borderBottom: "1px solid #E2E8F0",
              backgroundColor: "#0F172A",
              color: "#FFFFFF",
              height: `${headerBlockHeight}px`,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <div style={{ display: "flex", fontSize: "28px", fontWeight: 700, letterSpacing: "-0.01em" }}>
                {`График смен · ${schedule.datesRange}`}
              </div>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                padding: "8px 16px",
                borderRadius: "999px",
                backgroundColor: allAnswered ? "#166534" : "#92400E",
                color: allAnswered ? "#DCFCE7" : "#FEF3C7",
                fontSize: "16px",
                fontWeight: 700,
              }}
            >
              {`Ответили ${schedule.answeredCount} из ${schedule.totalCount}`}
            </div>
          </div>

          {/* Column headers */}
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: "#F8FAFC",
              borderBottom: "2px solid #E2E8F0",
              height: `${tableHeaderHeight}px`,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                width: "240px",
                paddingLeft: "28px",
                fontSize: "15px",
                fontWeight: 700,
                color: "#64748B",
                textTransform: "uppercase",
              }}
            >
              Сотрудник
            </div>
            {schedule.days.map((day) => (
              <div
                key={day.date}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  flex: 1,
                  borderLeft: "1px solid #E2E8F0",
                  height: "100%",
                }}
              >
                <div style={{ fontSize: "19px", fontWeight: 700, color: "#0F172A" }}>{day.short}</div>
                <div style={{ fontSize: "14px", fontWeight: 400, color: "#64748B", marginTop: "2px" }}>{day.date}</div>
              </div>
            ))}
          </div>

          {/* Employee rows */}
          {schedule.rows.map((row, rowIndex) => {
            const sublabel = statusSublabel(row.status);
            const rowBg = row.status === "pending" ? "#F8FAFC" : rowIndex % 2 === 1 ? "#FCFDFF" : "#FFFFFF";
            return (
              <div
                key={row.telegramId}
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  backgroundColor: rowBg,
                  borderBottom: "1px solid #E2E8F0",
                  height: `${rowHeight}px`,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    width: "240px",
                    paddingLeft: "28px",
                    paddingRight: "12px",
                  }}
                >
                  <div
                    style={{
                      fontSize: "19px",
                      fontWeight: 700,
                      color: row.status === "pending" ? "#64748B" : "#0F172A",
                    }}
                  >
                    {row.name}
                  </div>
                  {sublabel ? (
                    <div style={{ fontSize: "12px", fontWeight: 400, color: "#94A3B8", marginTop: "1px" }}>
                      {sublabel}
                    </div>
                  ) : null}
                </div>

                {schedule.days.map((day, dayIndex) => {
                  const canWork = row.status === "answered" && row.selectedDays.includes(dayIndex);
                  return (
                    <div
                      key={day.date}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flex: 1,
                        borderLeft: "1px solid #E2E8F0",
                        height: "100%",
                      }}
                    >
                      {canWork ? (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: "40px",
                            height: "40px",
                            borderRadius: "12px",
                            backgroundColor: "#DCFCE7",
                            border: "2px solid #22C55E",
                          }}
                        >
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                            <path
                              d="M5 13l4 4L19 7"
                              stroke="#15803D"
                              strokeWidth="3.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </div>
                      ) : row.status === "pending" || row.status === "unknown" ? (
                        <div style={{ fontSize: "18px", fontWeight: 700, color: "#CBD5E1" }}>?</div>
                      ) : (
                        <div style={{ fontSize: "20px", fontWeight: 400, color: "#CBD5E1" }}>—</div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}

          {/* Totals row */}
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: "#F8FAFC",
              height: `${totalsRowHeight}px`,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                width: "240px",
                paddingLeft: "28px",
                fontSize: "16px",
                fontWeight: 700,
                color: "#475569",
                textTransform: "uppercase",
              }}
            >
              Итого
            </div>
            {dayTotals.map((count, index) => (
              <div
                key={schedule.days[index].date}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flex: 1,
                  borderLeft: "1px solid #E2E8F0",
                  height: "100%",
                  fontSize: "21px",
                  fontWeight: 700,
                  color: count > 0 ? "#15803D" : "#94A3B8",
                }}
              >
                {count}
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    {
      width,
      height,
      fonts: [
        { name: "Ubuntu", data: regular, weight: 400, style: "normal" },
        { name: "Ubuntu", data: bold, weight: 700, style: "normal" },
      ],
    },
  );

  return new Uint8Array(await response.arrayBuffer());
}
