import React from "react";
export function UiIcon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    search: "m20 20-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    refresh: "M20 8a8 8 0 1 0 0 8M20 3v5h-5",
    plus: "M12 4v16M4 12h16",
    filter: "M3 4h18l-7 8v7l-4 2v-9L3 4",
    advanced: "M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6",
    sort: "M7 3v18m-4-4 4 4 4-4M14 5h7m-7 5h5m-5 5h3",
    columns: "M3 4h18v16H3V4m6 0v16m6-16v16M3 9h18",
    save: "M4 3h13l3 3v15H4V3m4 0v6h8V3M8 21v-8h8v8",
    excel: "M4 3h16v18H4V3m4 5 8 8m0-8-8 8",
    download: "M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4",
    pdf: "M5 3h10l4 4v14H5V3m10 0v5h4M8 12h7m-7 4h7",
    trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
    star: "m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6",
    user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-3a8 8 0 0 1 16 0v3",
    help: "M9 8a3 3 0 1 1 4 3c-1 1-1 1-1 3M12 17h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    close: "m6 6 12 12M18 6 6 18",
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || paths.columns} />
    </svg>
  );
}
export function BusinessClock() {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time className="business-clock" dateTime={now.toISOString()}>
      <span>
        {new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Colombo",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }).format(now)}
      </span>
      <small>
        {new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Colombo",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }).format(now)}
      </small>
    </time>
  );
}
