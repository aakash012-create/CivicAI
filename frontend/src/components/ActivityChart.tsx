interface ActivityChartProps {
  data: { label: string; value: number }[]
  loading: boolean
}

export default function ActivityChart({ data, loading }: ActivityChartProps) {
  if (loading) return <div className="grid h-full place-items-center text-xs text-slate-400">Loading activity…</div>
  const maxValue = Math.max(4, ...data.map((item) => item.value))
  const chartTop = 12
  const chartBottom = 145
  const chartHeight = chartBottom - chartTop
  const chartLeft = 38
  const chartWidth = 472
  const slotWidth = data.length ? chartWidth / data.length : chartWidth
  const barWidth = Math.min(28, slotWidth * 0.46)

  return <svg viewBox="0 0 520 178" className="h-full w-full" role="img" aria-label="New reports over the last seven days">
    {[0, 1, 2, 3].map((line) => {
      const y = chartTop + chartHeight * (line / 3)
      return <line key={line} x1={chartLeft} x2="510" y1={y} y2={y} stroke="#eef1eb" strokeDasharray="4 4" />
    })}
    {data.map((item, index) => {
      const barHeight = item.value ? Math.max(4, (item.value / maxValue) * (chartHeight - 4)) : 2
      const x = chartLeft + slotWidth * index + (slotWidth - barWidth) / 2
      const y = chartBottom - barHeight
      return <g key={`${item.label}-${index}`}>
        <rect x={x} y={y} width={barWidth} height={barHeight} rx="5" fill="#39805a"><title>{`${item.label}: ${item.value} reports`}</title></rect>
        <text x={x + barWidth / 2} y="168" textAnchor="middle" fill="#939b93" fontSize="10">{item.label}</text>
        {item.value > 0 && <text x={x + barWidth / 2} y={y - 5} textAnchor="middle" fill="#66736a" fontSize="9">{item.value}</text>}
      </g>
    })}
  </svg>
}
