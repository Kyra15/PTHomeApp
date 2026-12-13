import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check, CircleSlash, ListChecks, Target, TrendingUp } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/types';
import { BigButton } from '../components/BigButton';
import { CheckConnectionLink } from '../components/CheckConnectionLink';
import { TrendChart } from '../components/TrendChart';
import { getProgress } from '../lib/api';
import type { ProgressRange, ProgressResponse, ProgressSession, RomTrend } from '../lib/api';
import { changeLabel, formatDuration, periodWord, repsLabel, sessionDayLabel, sessionStatus } from '../lib/progressFormat';
import { flushQueue, pendingCount } from '../lib/sessionQueue';
import { useSlowHint } from '../hooks/useSlowHint';
import { colors, minTouchTarget, radii, spacing, type } from '../theme/theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Progress'>;

const RANGES: { key: ProgressRange; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'all', label: 'All time' },
];

/**
 * Progress & adherence history (F08, mockup docs/mockups/p6-progress.png, specs/001-patient-progress):
 * adherence and average form score for the chosen period, a range-of-motion trend per exercise (breaks
 * stay gaps), and the session list. Read-only; every number is also shown in words.
 */
export function ProgressScreen({ navigation }: Props) {
  const [range, setRange] = useState<ProgressRange>('month');
  // Last answer per period, so switching back to one is instant (it still refreshes in the background).
  const [byRange, setByRange] = useState<Partial<Record<ProgressRange, ProgressResponse>>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  const latest = useRef(range);

  const data = byRange[range];
  const slow = useSlowHint(loading && !data);

  const load = useCallback(async (which: ProgressRange) => {
    latest.current = which;
    setLoading(true);
    // A session saved on the phone while offline goes up first, so it shows here (FR-013).
    if (await pendingCount()) await flushQueue();
    const res = await getProgress(which);
    if (latest.current !== which) return; // the patient switched periods while this was loading
    if (res.data) setByRange((m) => ({ ...m, [which]: res.data as ProgressResponse }));
    setError(res.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    load(range);
  }, [load, range]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load(range);
    setRefreshing(false);
  };

  const trends = data?.rom_trends ?? [];
  const trend = trends.find((t) => t.exercise_id === exerciseId) ?? trends[0];

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      >
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} hitSlop={12} style={styles.back}>
            <Text style={styles.backChevron}>‹</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            Your Progress
          </Text>
        </View>

        <View style={styles.segment} accessibilityRole="tablist">
          {RANGES.map((r) => {
            const on = r.key === range;
            return (
              <Pressable
                key={r.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setRange(r.key)}
                style={[styles.segmentItem, on && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{r.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {!data && loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
            {slow && <Text style={[styles.muted, styles.centerText]}>Waking up the server. This can take up to a minute the first time each day.</Text>}
          </View>
        ) : !data ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Couldn&apos;t load your progress</Text>
            <Text style={styles.muted}>{error ?? 'Something went wrong. Please try again.'}</Text>
            <View style={{ height: spacing.md }} />
            <BigButton label="Try Again" onPress={() => load(range)} />
            <CheckConnectionLink />
          </View>
        ) : !data.has_history ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>No history yet</Text>
            <Text style={styles.body}>
              Your progress will show up here after you finish your first exercise. Each session adds to your charts.
            </Text>
          </View>
        ) : (
          <>
            {error && <Text style={[styles.muted, styles.staleNote]}>Showing saved numbers. {error}</Text>}

            <View style={styles.card}>
              <View style={styles.iconTitle}>
                <TrendingUp size={28} color={colors.primary} strokeWidth={2.25} />
                <Text style={styles.cardTitle}>Range of Motion</Text>
              </View>
              {trend ? (
                <>
                  {trends.length > 1 && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                      {trends.map((t) => {
                        const on = t.exercise_id === trend.exercise_id;
                        return (
                          <Pressable
                            key={t.exercise_id}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            onPress={() => setExerciseId(t.exercise_id)}
                            style={[styles.chip, on && styles.chipOn]}
                          >
                            <Text style={[styles.chipText, on && styles.chipTextOn]}>{t.exercise_name}</Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}
                  <RomSummary trend={trend} range={range} />
                  <View onLayout={(e) => setChartWidth(e.nativeEvent.layout.width)} style={{ marginTop: spacing.sm }}>
                    <TrendChart
                      points={trend.points}
                      width={chartWidth}
                      accessibilityLabel={`${trend.exercise_name} range of motion. ${
                        changeLabel(trend.change_deg, range) ?? 'Not enough sessions to compare yet'
                      }.`}
                    />
                  </View>
                  <Text style={[styles.muted, { marginTop: spacing.xs }]}>
                    Gaps mean no measured sessions in that stretch.
                  </Text>
                </>
              ) : (
                <Text style={styles.body}>No measurements {periodWord(range)} yet. Motion-tracked exercises add points here.</Text>
              )}
            </View>

            <View style={styles.statsRow}>
              <StatTile
                icon={Target}
                label="Adherence"
                value={data.adherence_pct === null ? null : `${data.adherence_pct}%`}
                empty="No exercises scheduled yet"
              />
              <StatTile
                icon={Check}
                label="Form score"
                value={data.form_score_avg === null ? null : `${data.form_score_avg}`}
                suffix="/100"
                empty="No measurements yet"
              />
            </View>

            <Text style={styles.sectionTitle} accessibilityRole="header">
              Sessions
            </Text>
            {data.sessions.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.body}>No sessions {periodWord(range)}. Try “All time” to see older ones.</Text>
              </View>
            ) : (
              <>
                {data.sessions.map((s) => (
                  <SessionRow key={s.id} session={s} today={data.date} />
                ))}
                {data.sessions_total > data.sessions.length && (
                  <Text style={[styles.muted, styles.centerText]}>
                    Showing your {data.sessions.length} most recent of {data.sessions_total} sessions.
                  </Text>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function RomSummary({ trend, range }: { trend: RomTrend; range: ProgressRange }) {
  const label = changeLabel(trend.change_deg, range);
  const up = (trend.change_deg ?? 0) > 0;
  return (
    <View style={{ marginTop: spacing.sm }}>
      <Text style={styles.body}>{trend.exercise_name}</Text>
      <Text style={[styles.change, { color: up ? colors.motionSuccess : colors.textPrimary }]}>
        {label ?? 'Do one more session to see your change'}
      </Text>
      <Text style={styles.muted}>
        {trend.measured_sessions} measured session{trend.measured_sessions === 1 ? '' : 's'}
      </Text>
    </View>
  );
}

function StatTile({
  icon: Icon,
  label,
  value,
  suffix,
  empty,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  suffix?: string;
  empty: string;
}) {
  return (
    <View style={[styles.card, styles.statTile]} accessible accessibilityLabel={`${label}: ${value === null ? empty : `${value}${suffix ?? ''}`}`}>
      <Icon size={28} color={colors.primary} strokeWidth={2.25} />
      {value === null ? (
        <Text style={[styles.body, { marginTop: 4 }]}>{empty}</Text>
      ) : (
        <Text style={styles.statValue}>
          {value}
          {suffix && <Text style={styles.statSuffix}>{suffix}</Text>}
        </Text>
      )}
      <Text style={styles.muted}>{label}</Text>
    </View>
  );
}

function SessionRow({ session: s, today }: { session: ProgressSession; today: string }) {
  const status = sessionStatus(s);
  const details = s.manual ? [] : [formatDuration(s.duration_seconds), repsLabel(s.reps_completed, s.target_reps_total)].filter(Boolean);
  const Icon = status === 'Ended early' ? CircleSlash : status === 'Checked off' ? ListChecks : Check;
  const tint = status === 'Ended early' ? colors.motionAlert : colors.motionSuccess;
  const day = sessionDayLabel(s.local_date, today);
  return (
    <View style={styles.sessionRow} accessible accessibilityLabel={`${s.exercise_name}, ${day}. ${status}. ${details.join(', ')}`}>
      <View style={[styles.sessionIcon, { backgroundColor: status === 'Ended early' ? colors.dangerSoft : colors.successSoft }]}>
        <Icon size={26} color={tint} strokeWidth={2.5} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{s.exercise_name}</Text>
        <Text style={styles.muted}>{[status, ...details].join(' · ')}</Text>
      </View>
      <Text style={styles.rowDay}>{day}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.md },
  back: { width: 48, height: 56, justifyContent: 'center' },
  backChevron: { fontSize: 48, lineHeight: 52, color: colors.textPrimary, fontWeight: '600' },
  title: { ...type.h1, color: colors.textPrimary, flex: 1 },
  segment: { flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: radii.md, padding: 4, marginBottom: spacing.md },
  segmentItem: { flex: 1, minHeight: minTouchTarget - 8, borderRadius: radii.md - 4, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.primary },
  segmentText: { ...type.body, fontWeight: '700', color: colors.textSecondary },
  segmentTextOn: { color: colors.textPrimary },
  center: { marginTop: spacing.xl, alignItems: 'center' },
  centerText: { textAlign: 'center', marginTop: spacing.md },
  staleNote: { marginBottom: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.md,
    borderWidth: 2,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  iconTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { ...type.h2, color: colors.textPrimary, flexShrink: 1 },
  body: { ...type.body, color: colors.textPrimary },
  muted: { ...type.caption, color: colors.textSecondary },
  change: { ...type.h2, marginTop: 2 },
  chips: { gap: spacing.xs, paddingTop: spacing.sm },
  chip: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { ...type.caption, fontWeight: '700', color: colors.textPrimary },
  chipTextOn: { color: colors.textOnDark },
  statsRow: { flexDirection: 'row', gap: spacing.sm },
  statTile: { flex: 1 },
  statValue: { ...type.h1, color: colors.textPrimary, marginTop: 4 },
  statSuffix: { ...type.caption, color: colors.textSecondary },
  sectionTitle: { ...type.h2, color: colors.textPrimary, marginTop: spacing.xs, marginBottom: spacing.sm },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: minTouchTarget,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.sm,
    marginBottom: spacing.xs,
    borderWidth: 2,
    borderColor: colors.border,
  },
  sessionIcon: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { ...type.body, fontWeight: '700', color: colors.textPrimary },
  rowDay: { ...type.caption, fontWeight: '700', color: colors.textSecondary, textAlign: 'right', maxWidth: 110 },
});
