'use client';
import Decimal from 'decimal.js';
const Ratio = Decimal.clone({ precision: 48 });

export function MetricChart({ title, labels, values, view, sequence = [] }: { title: string; labels: string[]; values: string[]; view: string; sequence?: string[] }) {
  const points = values.map((value) => new Ratio(value));
  if (!points.length) return null;
  const maximum = points.reduce((max, value) => value.abs().gt(max) ? value.abs() : max, new Ratio(1));
  if (view === 'line') {
    if (labels.some((label) => !/^\d{4}-\d{2}-\d{2}$/.test(label))) return <p>برای نمودار خطی، گروه‌بندی را روی فیلد تاریخ تنظیم کنید.</p>;
    const order = labels.map((label, index) => ({ label, value: points[index]! })).sort((a, b) => a.label.localeCompare(b.label));
    return <svg role="img" aria-label={title} viewBox="0 0 640 260"><title>{title}</title><line x1="30" x2="610" y1="130" y2="130" stroke="var(--border)" /><polyline fill="none" stroke="var(--link)" strokeWidth="3" points={order.map((point, index) => `${30 + index * 580 / Math.max(1, order.length - 1)},${130 - point.value.div(maximum).times(110).toNumber()}`).join(' ')} />{order.map((point, index) => <circle key={point.label} cx={30 + index * 580 / Math.max(1, order.length - 1)} cy={130 - point.value.div(maximum).times(110).toNumber()} r="4" fill="var(--link)"><title>{point.label}: {point.value.toString()}</title></circle>)}</svg>;
  }
  if (view === 'pie') {
    const total = points.reduce((sum, value) => sum.plus(value), new Ratio(0));
    if (points.some((value) => value.isNegative()) || total.isZero()) return <p>نمودار سهم برای مقدار منفی یا جمع صفر تعریف نمی‌شود؛ جدول مبنا را ببینید.</p>;
    return <svg role="img" aria-label={title} viewBox="0 0 640 260"><title>{title}</title>{points.map((value, index) => {
      const fraction = value.div(total).toNumber(), offset = points.slice(0, index).reduce((sum, point) => sum.plus(point), new Ratio(0)).div(total).toNumber();
      return <g key={index}><circle cx="320" cy="130" r="80" fill="none" stroke={`hsl(${index * 137.5 % 360} 55% 48%)`} strokeWidth="60" strokeDasharray={`${fraction * 502.6548} 502.6548`} strokeDashoffset={-offset * 502.6548} transform="rotate(-90 320 130)"><title>{labels[index]}: {values[index]}</title></circle></g>;
    })}</svg>;
  }
  if (view === 'funnel') {
    if (!sequence.length || labels.some((label) => !sequence.includes(label)) || points.some((value) => value.isNegative())) return <p>نمای قیف به ترتیب صریح مراحل و مقدارهای غیرمنفی نیاز دارد.</p>;
    const stages = sequence.map((label) => ({ label, index: labels.indexOf(label) })).filter((stage) => stage.index !== -1);
    return <div role="img" aria-label={title}>{stages.map((stage) => <div className="funnel-stage" key={stage.label}><div className="funnel-label"><span>{stage.label}</span><strong><bdi>{values[stage.index]}</bdi></strong></div><div className="funnel-track" aria-hidden="true"><div style={{ width: `${points[stage.index]!.div(maximum).times(100).toNumber()}%`, minWidth: points[stage.index]!.isZero() ? 0 : 2 }} /></div></div>)}</div>;
  }
  return <div role="img" aria-label={title}>{points.map((point, index) => <div key={index} className="report-bar"><span>{labels[index]}</span><div style={{ width: `${point.abs().div(maximum).times(100).toNumber()}%`, background: 'var(--section-accent)' }} /><strong>{values[index]}</strong></div>)}</div>;
}
