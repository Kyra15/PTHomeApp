import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import type { TrendPoint } from '../lib/api';
import { shortDate, trendSegments } from '../lib/progressFormat';
import { colors, spacing, type } from '../theme/theme';

interface Props {
  points: TrendPoint[];
  width: number;
  height?: number;
  color?: string;
  /** Read by VoiceOver instead of the drawing, e.g. "Shoulder Flexion range of motion, +12° this month". */
  accessibilityLabel: string;
}

const PAD = 10;

/**
 * Range-of-motion trend for the Progress screen (F08, mockup p6). Every measured point gets a dot; points
 * are joined only within a run of measured stretches, so a break (no sessions) is a visible gap and never
 * an invented line (spec FR-005, SC-003).
 */
export function TrendChart({ points, width, height = 160, color = colors.primary, accessibilityLabel }: Props) {
  const values = points.map((p) => p.avg_rom_deg);
  const measured = values.filter((v): v is number => v !== null);
  if (width <= 0 || measured.length === 0) return null;

  let lo = Math.min(...measured);
  let hi = Math.max(...measured);
  if (hi - lo < 10) {
    // A flat or tiny range would make a 2° wobble look dramatic; show at least a 10° window.
    const mid = (hi + lo) / 2;
    lo = mid - 5;
    hi = mid + 5;
  }
  const n = points.length;
  const x = (i: number) => (n === 1 ? width / 2 : PAD + (i * (width - PAD * 2)) / (n - 1));
  const y = (v: number) => height - PAD - ((v - lo) / (hi - lo)) * (height - PAD * 2);

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Svg width={width} height={height}>
        <Line x1={PAD} y1={height - PAD} x2={width - PAD} y2={height - PAD} stroke={colors.border} strokeWidth={2} />
        {trendSegments(values).map((run) =>
          run.length > 1 ? (
            <Polyline
              key={`l${run[0]}`}
              points={run.map((i) => `${x(i).toFixed(1)},${y(values[i] as number).toFixed(1)}`).join(' ')}
              fill="none"
              stroke={color}
              strokeWidth={4}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null,
        )}
        {values.map((v, i) =>
          v === null ? null : <Circle key={`d${i}`} cx={x(i)} cy={y(v)} r={6} fill={color} stroke={colors.surface} strokeWidth={2} />,
        )}
      </Svg>
      <View style={styles.axis}>
        <Text style={styles.axisText}>{shortDate(points[0].start)}</Text>
        {n > 1 && <Text style={styles.axisText}>{shortDate(points[n - 1].end)}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
  axisText: { ...type.caption, color: colors.textSecondary },
});
