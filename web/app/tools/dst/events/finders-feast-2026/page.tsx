"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Calendar,
  Crosshair,
  ExternalLink,
  Gift,
  Lock,
  Radar,
  Server,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { deployDstServer } from "../../_lib/deploy";
import { DAY_QUESTS, EVENT_CONFIG, KLEI_LINKS } from "./data";
import { FindersFeast3D } from "./FindersFeast3D";
import { InteractivePinMapModal } from "./InteractivePinMapModal";

type ModalKind = null | "annotated" | "calendar" | "vault" | "radar";

export default function FindersFeastSubPage() {
  const [selectedDay, setSelectedDay] = useState<number>(EVENT_CONFIG.latestDay);
  const [modal, setModal] = useState<ModalKind>(null);
  const [bgmMuted, setBgmMuted] = useState<boolean>(false);
  const [bgmPlaying, setBgmPlaying] = useState<boolean>(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mutedRef = useRef<boolean>(false);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const el = new Audio(EVENT_CONFIG.bgmUrl);
      el.loop = true;
      el.volume = 0.52;
      el.preload = "auto";
      audioRef.current = el;
    }
    return audioRef.current;
  }, []);

  const unlockBgm = useCallback(() => {
    if (mutedRef.current) return;
    const el = ensureAudio();
    if (!el.paused) return;
    void el
      .play()
      .then(() => setBgmPlaying(true))
      .catch(() => {});
  }, [ensureAudio]);

  const toggleBgm = useCallback(() => {
    const el = ensureAudio();
    if (!mutedRef.current && !el.paused) {
      mutedRef.current = true;
      setBgmMuted(true);
      setBgmPlaying(false);
      el.pause();
    } else {
      mutedRef.current = false;
      setBgmMuted(false);
      void el
        .play()
        .then(() => setBgmPlaying(true))
        .catch(() => {});
    }
  }, [ensureAudio]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current = null;
      }
    };
  }, []);

  const goDeploy = useCallback((game: "dont-starve-together" | "palworld-dedicated") => {
    deployDstServer(game);
  }, []);

  const currentQuest = useMemo(
    () => DAY_QUESTS[selectedDay - 1] ?? DAY_QUESTS[EVENT_CONFIG.latestDay - 1],
    [selectedDay]
  );

  const unlockedDays = useMemo(() => DAY_QUESTS.slice(0, EVENT_CONFIG.unlockedDays), []);

  return (
    <div
      onPointerDown={unlockBgm}
      className="relative flex min-h-[100dvh] w-full flex-col justify-between overflow-x-clip bg-[#0b1019] text-[#f3f0e8]"
    >
      {/* Standalone 3D Official Klei Winter Diorama (Zero placeholder geometry!) */}
      <FindersFeast3D activeDay={selectedDay} onSelectDay={setSelectedDay} />

      {/* Soft readability edge scrim */}
      <div
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            "linear-gradient(180deg, rgba(11,16,25,0.68) 0%, transparent 22%, transparent 66%, rgba(11,16,25,0.88) 100%)",
        }}
      />

      {/* 1. CLEAN TOP BAR */}
      <header className="relative z-20 mx-auto flex h-16 w-full max-w-[1360px] items-center justify-between gap-2 px-3 sm:px-5 md:px-10">
        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          <Link
            href="/tools/dst"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-[#0e1420]/75 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-[#dce4f0] backdrop-blur-md transition hover:border-[#f0ad42] hover:text-white sm:px-3.5"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">返回</span>
            <span className="hidden sm:inline">活动时间线</span>
          </Link>
          <span className="hidden font-serif text-base font-black tracking-wide whitespace-nowrap text-[#f7f2e7] md:inline">
            冬日寻宝盛宴
          </span>
          <span className="hidden rounded-full border border-[#f0ad42]/30 bg-[#f0ad42]/12 px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[#f7cb75] lg:inline">
            {EVENT_CONFIG.periodLabel}
          </span>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={toggleBgm}
            aria-label={bgmMuted ? "开启活动原声 BGM" : bgmPlaying ? "静音活动 BGM" : "播放活动原声 BGM"}
            title={bgmMuted ? "开启活动原声 BGM" : bgmPlaying ? "静音活动 BGM" : "播放活动原声 BGM"}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border backdrop-blur-md transition ${
              bgmMuted
                ? "border-white/15 bg-[#0e1420]/60 text-[#7d8da6] hover:text-white"
                : bgmPlaying
                  ? "border-[#f0ad42]/65 bg-[#2a1f12]/85 text-[#f7cb75] shadow-[0_0_12px_rgba(240,173,66,0.28)] hover:bg-[#f0ad42] hover:text-[#100d09]"
                  : "border-white/15 bg-[#0e1420]/75 text-[#dce4f0] hover:border-[#f0ad42] hover:text-[#f7cb75]"
            }`}
          >
            {bgmMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className="flex shrink-0 items-center gap-1.5 text-xs sm:gap-2">
          <button
            type="button"
            onClick={() => setModal("vault")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-[#0e1420]/75 px-3 py-1.5 font-semibold whitespace-nowrap text-[#dce4f0] backdrop-blur-md transition hover:border-white/40 sm:px-3.5"
          >
            <Gift className="h-3.5 w-3.5 shrink-0 text-[#f0ad42]" />
            <span className="sm:hidden">福利</span>
            <span className="hidden sm:inline">额外福利</span>
          </button>
          <button
            type="button"
            onClick={() => setModal("radar")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-[#0e1420]/75 px-3 py-1.5 font-semibold whitespace-nowrap text-[#dce4f0] backdrop-blur-md transition hover:border-white/40 sm:px-3.5"
          >
            <Radar className="h-3.5 w-3.5 shrink-0 text-[#7cc6f7]" />
            <span className="hidden sm:inline">雷达脚本</span>
            <span className="sm:hidden">雷达</span>
          </button>
          <button
            type="button"
            onClick={() => goDeploy("dont-starve-together")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#f0ad42] px-3 py-1.5 font-bold whitespace-nowrap text-[#100d09] shadow-lg transition hover:brightness-110 sm:px-4"
          >
            <Server className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">开服</span>
            <span className="hidden sm:inline">一键开服</span>
          </button>
        </nav>
      </header>

      {/* 2. FOCUSED FLOATING QUEST CARD (Real Klei Sprite + Real Annotated Map + Single Official CTA, Zero Claim State!) */}
      <main className="pointer-events-none relative z-20 mx-auto flex w-full max-w-[1360px] flex-1 items-end px-5 pb-6 md:items-center md:justify-end md:px-10 md:pb-0">
        <div className="pointer-events-auto w-full max-w-[400px] rounded-3xl border border-white/15 bg-[#0c111b]/84 p-6 shadow-2xl backdrop-blur-xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentQuest.day}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="min-h-[258px]"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-block rounded-full bg-[#f0ad42]/20 px-3 py-1 text-xs font-bold text-[#f7cb75]">
                    {currentQuest.dateLabel} · 第 {currentQuest.day} 日
                  </span>
                  <h1 className="mt-3 font-serif text-3xl font-black text-[#faf5ea]">
                    {currentQuest.reward}
                  </h1>
                </div>

                {currentQuest.rewardImage && (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border border-[#f0ad42]/35 bg-gradient-to-b from-[#201912] to-[#111520] p-2 shadow-[0_8px_24px_rgba(240,173,66,0.18)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={currentQuest.rewardImage}
                      alt={currentQuest.reward}
                      className="max-h-full max-w-full object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.6)]"
                    />
                  </div>
                )}
              </div>

              <p className="mt-2.5 min-h-[2.5rem] text-sm font-semibold text-[#e6edf7]">
                {currentQuest.target}
              </p>
              <p className="mt-1.5 min-h-[2.75rem] text-xs leading-5 text-[#98a6bc]">
                {currentQuest.note}
              </p>

              {/* Clickable Live 1:1 Pin-Overlaid Island Mini-Map Preview */}
              {currentQuest.status === "unlocked" && (
                <button
                  type="button"
                  onClick={() => setModal("annotated")}
                  className="group mt-4 flex w-full items-center gap-3.5 rounded-2xl border border-white/15 bg-[#080d16]/90 p-2.5 text-left transition hover:border-[#f0ad42]/70 hover:bg-[#0d1422]"
                >
                  <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-black">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={EVENT_CONFIG.fullMapImage}
                      alt={`第 ${currentQuest.day} 日全图点位预览`}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                    {currentQuest.targets.map((t, idx) => (
                      <span
                        key={idx}
                        style={{ left: `${t.x}%`, top: `${t.y}%` }}
                        className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/80 shadow ${
                          t.kind === "tool"
                            ? "h-2.5 w-2.5 bg-[#ef4444] ring-2 ring-[#fef08a]/80"
                            : "h-2 w-2 bg-[#f59e0b]"
                        }`}
                      />
                    ))}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#faf5ea]">
                      <Crosshair className="h-3.5 w-3.5 text-[#f0ad42]" />
                      <span>交互式全图点位</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-[#98a6bc]">
                      已精确标出 {currentQuest.targets.length} 处坐标，支持滚轮缩放、拖拽与逐点聚焦
                    </p>
                    <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#f0ad42]/18 px-2.5 py-0.5 text-[11px] font-bold text-[#f7cb75] transition group-hover:bg-[#f0ad42] group-hover:text-[#110d08]">
                      查看全图点位
                    </span>
                  </div>
                </button>
              )}

              {/* Official Event CTA + Direct Klei Transactions Verification */}
              <div className="mt-5 flex items-center gap-2">
                {currentQuest.status === "unlocked" ? (
                  <>
                    <a
                      href={EVENT_CONFIG.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#c93b2b] px-4 text-xs font-bold whitespace-nowrap text-white shadow-[0_8px_22px_rgba(201,59,43,0.4)] transition hover:brightness-110"
                    >
                      <span>前往官方页</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <a
                      href={EVENT_CONFIG.transactionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="打开科雷官方领奖记录核对皮肤"
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold whitespace-nowrap text-[#e2e8f0] transition hover:border-[#f0ad42] hover:text-white"
                    >
                      <span>领奖记录</span>
                      <ExternalLink className="h-3 w-3 opacity-75" />
                    </a>
                  </>
                ) : (
                  <span className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/5 text-xs text-[#8f9db3]">
                    <Lock className="h-3.5 w-3.5" />
                    待科雷官方解锁
                  </span>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* 3. CLEAN BOTTOM DAY SELECTOR (No claim checkmarks!) */}
      <footer className="relative z-20 mx-auto w-full max-w-[1360px] px-4 pb-5 sm:px-5 md:px-10 md:pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-3xl border border-white/12 bg-[#0c111b]/82 px-3.5 py-2.5 backdrop-blur-xl md:rounded-full md:px-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {unlockedDays.map((q) => {
              const active = q.day === selectedDay;
              return (
                <button
                  key={q.day}
                  type="button"
                  onClick={() => setSelectedDay(q.day)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition ${
                    active
                      ? "bg-[#f0ad42] text-[#110d08] shadow"
                      : "border border-white/12 text-[#d5deeb] hover:border-[#f0ad42] hover:text-white"
                  }`}
                >
                  {q.rewardImage && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={q.rewardImage}
                      alt={q.reward}
                      className="h-5 w-5 shrink-0 object-contain"
                    />
                  )}
                  <span>D{q.day}</span>
                  <span className="hidden md:inline">{q.reward}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setModal("calendar")}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-4 text-xs font-semibold text-[#e2e8f2] transition hover:border-[#f0ad42]"
          >
            <Calendar className="h-3.5 w-3.5 text-[#f0ad42]" />
            <span>全月 31 日</span>
          </button>
        </div>
      </footer>

      {/* 4. CLEAN MODALS (Interactive Full-Map Radar / 31-Day Overview / Extra Klei Links / PC Radar) */}
      <AnimatePresence>
        {modal === "annotated" && (
          <InteractivePinMapModal
            unlockedDays={unlockedDays}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            onClose={() => setModal(null)}
          />
        )}

        {modal && modal !== "annotated" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setModal(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/15 bg-[#0e1420] p-6 text-[#f3f0e8] shadow-2xl"
            >
              <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
                <h2 className="font-serif text-lg font-black">
                  {modal === "calendar" && "十二月 31 日活动日历"}
                  {modal === "vault" && "科雷官方额外福利链接（直连 klei.com）"}
                  {modal === "radar" && "PC 端按日精准高亮油猴脚本 v2.2"}
                </h2>
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="rounded-full border border-white/15 p-1.5 text-[#9aa8be] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {modal === "calendar" && (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {DAY_QUESTS.map((q) => {
                    const locked = q.status === "locked";
                    return (
                      <button
                        key={q.day}
                        type="button"
                        onClick={() => {
                          setSelectedDay(q.day);
                          setModal(null);
                        }}
                        className={`flex flex-col items-start justify-between rounded-2xl border p-2.5 text-left transition ${
                          q.day === selectedDay
                            ? "border-[#f0ad42] bg-[#f0ad42]/20 text-white"
                            : locked
                              ? "border-white/8 bg-white/[0.02] text-[#606f85]"
                              : "border-white/15 bg-white/5 text-[#e6edf7] hover:border-[#f0ad42]"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between text-xs font-bold">
                          <span>{String(q.day).padStart(2, "0")}</span>
                          {locked ? <Lock className="h-3 w-3 opacity-50" /> : null}
                        </div>
                        <span className="mt-1.5 line-clamp-1 text-[10.5px] opacity-85">
                          {locked ? "待解锁" : q.reward}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {modal === "vault" && (
                <div className="divide-y divide-white/8">
                  {KLEI_LINKS.filter((l) => l.id !== "feast").map((item) => (
                    <a
                      key={item.id}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between py-3.5 text-sm text-[#e4ebf5] transition hover:text-[#f5c469]"
                    >
                      <span>{item.title}</span>
                      <span className="inline-flex items-center gap-2 text-xs text-[#8f9db3]">
                        <span>{item.tag}</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </span>
                    </a>
                  ))}
                </div>
              )}

              {modal === "radar" && (
                <div className="space-y-4">
                  <p className="text-xs leading-6 text-[#b3c0d4]">
                    v2.1 独立浮层按日精准过滤（<code className="rounded bg-black/50 px-1.5 py-0.5">@grant none</code>）：支持{" "}
                    <strong className="text-[#f7cb75]">D1 – D7</strong> 按日切换与自动识别卷轴，仅标注当日任务目标与编号，且点击地图元素后标注不会消失。
                  </p>
                  <ol className="space-y-1.5 text-xs text-[#98a6bc]">
                    <li>1. 安装 Tampermonkey 或 Violentmonkey 浏览器扩展</li>
                    <li>2. 点击下方按钮覆盖更新至 v2.1.0（右下角标题显示「精准雷达 v2.1」即生效）</li>
                    <li>3. 刷新 findersfeast.klei.com，自动亮起当日目标并支持「定位下一个」逐个直达</li>
                  </ol>
                  <a
                    href={EVENT_CONFIG.radarScriptUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 items-center rounded-full bg-[#f0ad42] px-5 text-xs font-bold text-[#100d09] hover:brightness-110"
                  >
                    更新脚本 v2.2.3
                  </a>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quiet non-official Klei fan-creation attribution */}
      <div className="pointer-events-none fixed right-3 bottom-2 z-20 hidden text-[10px] tracking-wide text-[#94a3b8]/55 lg:block">
        非官方玩家攻略页 · 活动素材版权归 Klei Entertainment 所有
      </div>
    </div>
  );
}
