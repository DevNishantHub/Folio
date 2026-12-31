import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

export function StatsPage() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { data, isError } = useQuery({ queryKey: ['stats'], queryFn: () => api.getStats(tz), staleTime: 0 });
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Reading stats</h1>
      {isError && <p className="text-sm text-fg-secondary">Stats could not load. Check your connection.</p>}
      {data && (
        <>
          <dl className="border border-border divide-y divide-border">
            {[
              ['Current streak', days(data.currentStreak)],
              ['Longest streak', days(data.longestStreak)],
              ['Days you opened a book', days(data.daysRead)],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between px-4 py-3 text-sm">
                <dt className="text-fg-secondary">{label}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Recently finished</h2>
            {data.finished.length === 0 && (
              <p className="text-sm text-fg-secondary">Books appear here once you reach the last page.</p>
            )}
            <ul className="divide-y divide-border">
              {data.finished.map((b) => (
                <li key={b.bookId} className="py-2.5 text-sm">
                  <Link to={`/read/${b.bookId}`} className="hover:underline">{b.title}</Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
