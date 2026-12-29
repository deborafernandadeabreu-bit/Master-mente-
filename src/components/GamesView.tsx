import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Gamepad2,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import type { GameType, QuestionItem } from '../types';

function shuffleItems<T>(items: T[]): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function shuffleDifferent<T>(items: T[]): T[] {
  const shuffled = shuffleItems(items);
  if (shuffled.length > 1 && shuffled.every((item, index) => item === items[index])) {
    [shuffled[0], shuffled[1]] = [shuffled[1], shuffled[0]];
  }
  return shuffled;
}

export interface QuestionRotationNotice {
  active: boolean;
  achievementTitle: string | null;
  refreshedCount: number | null;
  reason?: string | null;
}

const GAME_TYPES: Array<{ id: GameType | 'all'; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'quiz', label: 'Quiz' },
  { id: 'author', label: 'Descubra o autor' },
  { id: 'matching', label: 'Associação' },
  { id: 'timeline', label: 'Linha do tempo' },
  { id: 'essay', label: 'Discursiva' },
  { id: 'challenge', label: 'Desafio' },
];

const GAME_LABELS: Record<GameType, string> = {
  quiz: 'Quiz de múltipla escolha',
  author: 'Descubra o autor',
  matching: 'Associação de conceitos',
  timeline: 'Linha do tempo',
  essay: 'Pergunta discursiva',
  challenge: 'Desafio de aplicação',
};

interface GamesViewProps {
  questions: QuestionItem[];
  xp: number;
  level: number;
  initialGameType?: GameType | 'all';
  rotationNotice?: QuestionRotationNotice | null;
  onDismissRotationNotice?: () => void;
  onSubmitAnswer: (input: {
    questionId: number;
    userAnswer: string;
    isCorrect: boolean;
    feedback?: string;
  }) => Promise<void>;
  onSeedStarter: () => Promise<void>;
  onOpenLibrary: () => void;
}

export default function GamesView({
  questions,
  xp,
  level,
  initialGameType = 'all',
  rotationNotice,
  onDismissRotationNotice,
  onSubmitAnswer,
  onSeedStarter,
  onOpenLibrary,
}: GamesViewProps) {
  const [filterType, setFilterType] = useState<GameType | 'all'>(initialGameType);
  const [activeIndex, setActiveIndex] = useState(0);
  const [roundKey, setRoundKey] = useState(0);
  const [previousQuestionId, setPreviousQuestionId] = useState<number | null>(null);

  useEffect(() => {
    setFilterType(initialGameType);
  }, [initialGameType]);

  // Interactive states per question
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [essayText, setEssayText] = useState('');
  const [showModelAnswer, setShowModelAnswer] = useState(false);

  // Matching state
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [matchedMap, setMatchedMap] = useState<Record<string, string>>({});
  const [matchingError, setMatchingError] = useState<string | null>(null);

  // Timeline state
  const [timelineOrder, setTimelineOrder] = useState<Array<{ year: string; label: string }>>([]);

  // Feedback
  const [result, setResult] = useState<{
    isCorrect: boolean;
    message: string;
    points: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingSubmission, setPendingSubmission] = useState<{
    isCorrect: boolean;
    userAnswer: string;
    feedback?: string;
  } | null>(null);
  const submittingRef = useRef(false);

  // Sorteia apenas quando a composição da lista muda. Atualizações de XP/respostas
  // podem trazer novos objetos do dashboard, mas não devem trocar a questão em tela.
  const questionIdSignature = questions.map((question) => question.id).join('|');
  const shuffledQuestionIds = useMemo(() => {
    const pool = filterType === 'all'
      ? questions
      : questions.filter((question) => question.gameType === filterType);
    const ids = shuffleItems(pool.map((question) => question.id));
    if (ids.length > 1 && ids[0] === previousQuestionId) {
      [ids[0], ids[1]] = [ids[1], ids[0]];
    }
    return ids;
  }, [questionIdSignature, filterType, roundKey, previousQuestionId]);

  // Sempre usa os dados mais recentes, mantendo a ordem estável por ID.
  const filtered = shuffledQuestionIds
    .map((id) => questions.find((question) => question.id === id))
    .filter((question): question is QuestionItem => Boolean(question));

  const safeIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;
  const currentQuestion = filtered[safeIndex] ?? null;

  useEffect(() => {
    setActiveIndex(0);
  }, [filterType]);

  useEffect(() => {
    if (activeIndex >= filtered.length && filtered.length > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, filtered.length]);

  useEffect(() => {
    setSelectedOption('');
    setEssayText('');
    setShowModelAnswer(false);
    setSelectedLeft(null);
    setMatchedMap({});
    setMatchingError(null);
    setSubmitError(null);
    setPendingSubmission(null);
    setResult(null);

    if (currentQuestion?.gameType === 'timeline' && currentQuestion.timelineEvents) {
      // A ordem inicial muda a cada partida para que a atividade não fique decorada.
      setTimelineOrder(shuffleDifferent(currentQuestion.timelineEvents));
    } else {
      setTimelineOrder([]);
    }
  }, [currentQuestion?.id]);

  const shuffledRightOptions = useMemo(() => {
    if (!currentQuestion?.matchingPairs) return [];
    return shuffleItems(currentQuestion.matchingPairs.map((p) => p.right));
  }, [currentQuestion?.id]);

  const shuffledOptions = useMemo(() => {
    if (!currentQuestion?.options) return [];
    return shuffleItems(currentQuestion.options);
  }, [currentQuestion?.id]);

  const finishRound = async (
    isCorrect: boolean,
    userAnswer: string,
    customFeedback?: string,
  ) => {
    if (!currentQuestion || submittingRef.current || result) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    const submission = {
      questionId: currentQuestion.id,
      userAnswer,
      isCorrect,
      feedback: customFeedback ?? currentQuestion.explanation,
    };
    setPendingSubmission({ isCorrect, userAnswer, feedback: submission.feedback });
    try {
      await onSubmitAnswer(submission);
      setPendingSubmission(null);
      setResult({
        isCorrect,
        message: customFeedback ?? currentQuestion.explanation,
        points: isCorrect ? currentQuestion.points : 5,
      });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Não foi possível salvar sua resposta. Tente novamente.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleMoveTimeline = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= timelineOrder.length) return;
    const copy = [...timelineOrder];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setTimelineOrder(copy);
  };

  const handleRightClick = (rightVal: string) => {
    if (!selectedLeft || !currentQuestion?.matchingPairs || submitting || result) return;
    const pair = currentQuestion.matchingPairs.find((p) => p.left === selectedLeft);
    if (pair && pair.right === rightVal) {
      const next = { ...matchedMap, [selectedLeft]: rightVal };
      setMatchedMap(next);
      setSelectedLeft(null);
      setMatchingError(null);
      if (Object.keys(next).length === currentQuestion.matchingPairs.length) {
        void finishRound(true, 'Todas as associações corretas');
      }
    } else {
      // Erros na Associação são feedback de aprendizagem, não encerram nem pontuam a questão.
      setMatchingError(`Ainda não é essa. Tente outra definição para "${selectedLeft}".`);
      setSelectedLeft(null);
    }
  };

  const handleNext = () => {
    if (filtered.length === 0) return;
    if (activeIndex >= filtered.length - 1) {
      setPreviousQuestionId(currentQuestion?.id ?? null);
      setRoundKey((key) => key + 1);
      setActiveIndex(0);
      return;
    }
    setActiveIndex((i) => i + 1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl lg:text-3xl font-bold text-white">
            Arena de Jogos
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            6 modalidades para fixação ativa, ganho de XP e agendamento automático de revisão.
          </p>
        </div>

        <div className="inline-flex items-center gap-3 rounded-xl bg-[#0d162b] border border-[#f5c451]/35 px-4 py-2 shrink-0 self-start md:self-auto">
          <Trophy className="h-4 w-4 text-[#f5c451]" />
          <span className="font-mono text-sm font-semibold text-[#f5c451] tabular-nums">
            Nível {level} · {xp} XP
          </span>
        </div>
      </div>

      {/* Achievement Question Rotation Banner */}
      {rotationNotice && (rotationNotice.active || rotationNotice.achievementTitle) && (
        <div
          role="status"
          className="rounded-2xl border border-[#f5c451]/45 bg-gradient-to-r from-[#281652]/95 via-[#181943]/95 to-[#2b2011]/90 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <Sparkles
              className={`h-5 w-5 text-[#f5c451] shrink-0 ${
                rotationNotice.active ? 'animate-pulse' : ''
              }`}
            />
            <div className="min-w-0">
              {rotationNotice.active ? (
                <p className="text-sm font-semibold text-[#fae28c]">
                  Nova conquista{rotationNotice.achievementTitle ? `: ${rotationNotice.achievementTitle}` : ''}! Renovando as perguntas com base no seu material...
                </p>
              ) : rotationNotice.reason === 'no_materials' ? (
                <p className="text-sm text-amber-100">
                  Conquista <strong>{rotationNotice.achievementTitle}</strong> desbloqueada! Envie um material na Biblioteca para que as perguntas mudem automaticamente a cada conquista.
                </p>
              ) : (
                <p className="text-sm font-semibold text-[#fae28c]">
                  Conquista <strong>{rotationNotice.achievementTitle}</strong>: {rotationNotice.refreshedCount ?? 0} novas perguntas geradas com base no seu material!
                </p>
              )}
            </div>
          </div>
          {!rotationNotice.active && (
            <div className="flex items-center gap-2 shrink-0">
              {rotationNotice.reason === 'no_materials' ? (
                <button
                  type="button"
                  onClick={() => {
                    onDismissRotationNotice?.();
                    onOpenLibrary();
                  }}
                  className="min-h-[34px] rounded-lg mm-btn-gold px-3.5 text-xs font-bold whitespace-nowrap"
                >
                  Enviar material
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setFilterType('all');
                    setActiveIndex(0);
                    setResult(null);
                    onDismissRotationNotice?.();
                  }}
                  className="min-h-[34px] rounded-lg mm-btn-gold px-3.5 text-xs font-bold whitespace-nowrap"
                >
                  Jogar novas perguntas
                </button>
              )}
              <button
                type="button"
                onClick={() => onDismissRotationNotice?.()}
                className="min-h-[34px] rounded-lg border border-slate-700 px-3 text-xs text-slate-300 hover:text-white"
              >
                Fechar
              </button>
            </div>
          )}
        </div>
      )}

      {/* Mode Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {GAME_TYPES.map((g) => {
          const active = filterType === g.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => setFilterType(g.id)}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                active
                  ? 'bg-[#211b44] border-[#a78bfa]/55 text-[#c4b5fd]'
                  : 'bg-[#0b1326] border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {g.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="mm-surface rounded-2xl p-12 text-center space-y-4">
          <Gamepad2 className="h-9 w-9 text-slate-600 mx-auto" />
          <h2 className="font-display text-lg font-semibold text-white">
            Nenhuma atividade disponível neste modo
          </h2>
          <p className="text-sm text-slate-400 max-w-md mx-auto">
            Gere jogos automaticamente a partir de um material enviado na Biblioteca ou carregue os exemplos fictícios identificados.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onOpenLibrary}
              className="min-h-[40px] rounded-xl bg-[#22d3ee] px-5 text-sm font-semibold text-[#05101e] hover:bg-[#38bdf8]"
            >
              Ir para Biblioteca
            </button>
            <button
              type="button"
              onClick={() => void onSeedStarter()}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-[#a78bfa]/45 bg-[#a78bfa]/15 px-5 text-sm font-medium text-[#c4b5fd] hover:bg-[#a78bfa]/25"
            >
              <Sparkles className="h-4 w-4" />
              <span>Carregar exemplos</span>
            </button>
          </div>
        </div>
      ) : (
        currentQuestion && (
          <section className="mm-surface rounded-2xl p-6 lg:p-8 max-w-3xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-[#a78bfa]">
                  {GAME_LABELS[currentQuestion.gameType]}
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-[#f5c451] font-mono tabular-nums">
                  +{currentQuestion.points} XP
                </span>
                {currentQuestion.isExample && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-400">Exemplo</span>
                  </>
                )}
              </div>

              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {safeIndex + 1}/{filtered.length}
              </span>
            </div>

            <h2 className="font-display text-xl lg:text-2xl font-bold text-white leading-snug">
              {currentQuestion.prompt}
            </h2>

            {/* QUIZ & AUTHOR */}
            {(currentQuestion.gameType === 'quiz' ||
              currentQuestion.gameType === 'author') && (
              <div className="space-y-3">
                {shuffledOptions.map((opt) => {
                  const chosen = selectedOption === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={Boolean(result) || submitting}
                      onClick={() => setSelectedOption(opt)}
                      className={`w-full text-left rounded-xl p-4 border text-sm transition-colors ${
                        chosen
                          ? 'bg-[#1a2248] border-[#f5c451]/70 text-white'
                          : 'bg-[#080f1f] border-slate-800 text-slate-200 hover:border-slate-600'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}

                {!result && (
                  <button
                    type="button"
                    disabled={!selectedOption || submitting}
                    onClick={() =>
                      void finishRound(
                        selectedOption === currentQuestion.correctAnswer,
                        selectedOption,
                      )
                    }
                    className="min-h-[42px] rounded-xl bg-[#f5c451] text-[#090e1c] font-display text-sm font-semibold px-6 hover:bg-amber-300 disabled:opacity-50"
                  >
                    {submitting ? 'Verificando...' : 'Confirmar resposta'}
                  </button>
                )}
              </div>
            )}

            {/* MATCHING */}
            {currentQuestion.gameType === 'matching' && currentQuestion.matchingPairs && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2.5">
                  <p className="text-xs text-slate-400">1. Escolha um conceito</p>
                  {currentQuestion.matchingPairs.map((pair) => {
                    const isMatched = Boolean(matchedMap[pair.left]);
                    const isSelected = selectedLeft === pair.left;
                    return (
                      <button
                        key={pair.left}
                        type="button"
                        disabled={isMatched || Boolean(result) || submitting}
                        onClick={() => setSelectedLeft(pair.left)}
                        className={`w-full text-left rounded-xl p-3.5 border text-sm transition-colors ${
                          isMatched
                            ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                            : isSelected
                              ? 'bg-[#211b44] border-[#a78bfa] text-white'
                              : 'bg-[#080f1f] border-slate-800 text-slate-200 hover:border-slate-600'
                        }`}
                      >
                        {pair.left}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2.5">
                  <p className="text-xs text-slate-400">2. Associe à definição</p>
                  {shuffledRightOptions.map((rightVal) => {
                    const isUsed = Object.values(matchedMap).includes(rightVal);
                    return (
                      <button
                        key={rightVal}
                        type="button"
                        disabled={isUsed || !selectedLeft || Boolean(result) || submitting}
                        onClick={() => handleRightClick(rightVal)}
                        className={`w-full text-left rounded-xl p-3.5 border text-sm transition-colors ${
                          isUsed
                            ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                            : selectedLeft
                              ? 'bg-[#0d162b] border-[#f5c451]/45 text-slate-100 hover:bg-[#192344]'
                              : 'bg-[#080f1f] border-slate-800 text-slate-400'
                        }`}
                      >
                        {rightVal}
                      </button>
                    );
                  })}
                </div>
                {matchingError && !result && (
                  <p role="status" className="sm:col-span-2 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
                    {matchingError} A pontuação só é registrada quando todas estiverem corretas.
                  </p>
                )}
              </div>
            )}

            {/* TIMELINE */}
            {currentQuestion.gameType === 'timeline' && timelineOrder.length > 0 && (
              <div className="space-y-4">
                <div className="space-y-2.5">
                  {timelineOrder.map((ev, idx) => (
                    <div
                      key={ev.year}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[#080f1f] border border-slate-800 p-4"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-xs text-[#f5c451] mr-2">
                          {idx + 1}º
                        </span>
                        <span className="text-sm text-slate-100">{ev.label}</span>
                      </div>
                      {!result && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label="Mover para cima"
                            disabled={idx === 0}
                            onClick={() => handleMoveTimeline(idx, -1)}
                            className="h-8 w-8 rounded-lg border border-slate-700 inline-flex items-center justify-center text-slate-300 disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Mover para baixo"
                            disabled={idx === timelineOrder.length - 1}
                            onClick={() => handleMoveTimeline(idx, 1)}
                            className="h-8 w-8 rounded-lg border border-slate-700 inline-flex items-center justify-center text-slate-300 disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {!result && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      const attempt = timelineOrder.map((e) => e.year).join('|');
                      void finishRound(attempt === currentQuestion.correctAnswer, attempt);
                    }}
                    className="min-h-[42px] rounded-xl bg-[#f5c451] text-[#090e1c] font-display text-sm font-semibold px-6 hover:bg-amber-300"
                  >
                    Verificar ordem cronológica
                  </button>
                )}
              </div>
            )}

            {/* ESSAY & CHALLENGE */}
            {(currentQuestion.gameType === 'essay' ||
              currentQuestion.gameType === 'challenge') && (
              <div className="space-y-4">
                <textarea
                  value={essayText}
                  onChange={(e) => setEssayText(e.target.value)}
                  rows={5}
                  disabled={Boolean(result) || submitting}
                  placeholder="Redija sua resposta com clareza antes de comparar com o gabarito esperado..."
                  className="w-full rounded-xl bg-[#080f1f] border border-slate-800 p-4 text-sm text-white placeholder:text-slate-500 focus:border-[#a78bfa] focus:outline-none"
                />

                {!showModelAnswer && !result && (
                  <button
                    type="button"
                    disabled={!essayText.trim()}
                    onClick={() => setShowModelAnswer(true)}
                    className="min-h-[42px] rounded-xl bg-[#a78bfa] text-[#0b1020] font-display text-sm font-semibold px-6 hover:bg-violet-300 disabled:opacity-50"
                  >
                    Comparar com resposta esperada
                  </button>
                )}

                {showModelAnswer && !result && (
                  <div className="rounded-xl bg-[#0b1227] border border-[#f5c451]/40 p-4 space-y-4">
                    <div>
                      <p className="text-xs font-medium text-[#f5c451] mb-1">
                        Resposta-modelo
                      </p>
                      <p className="text-sm text-slate-200 leading-relaxed">
                        {currentQuestion.correctAnswer}
                      </p>
                    </div>
                    <p className="text-xs text-slate-400">
                      Sua resposta contemplou os pontos essenciais?
                    </p>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => void finishRound(true, essayText)}
                        className="min-h-[38px] rounded-lg bg-[#f5c451] text-[#090e1c] px-4 text-xs font-semibold"
                      >
                        Sim, acertei (+{currentQuestion.points} XP)
                      </button>
                      <button
                        type="button"
                        onClick={() => void finishRound(false, essayText)}
                        className="min-h-[38px] rounded-lg border border-slate-700 text-slate-200 px-4 text-xs font-medium hover:bg-slate-800"
                      >
                        Preciso revisar (+5 XP)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {submitError && !result && (
              <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/25 p-3 text-sm text-rose-200">
                <p>{submitError}</p>
                <p className="mt-1 text-xs text-rose-300">O servidor não confirmou o registro desta resposta.</p>
                {pendingSubmission && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void finishRound(pendingSubmission.isCorrect, pendingSubmission.userAnswer, pendingSubmission.feedback)}
                    className="mt-3 min-h-[38px] rounded-lg bg-rose-200 px-4 text-xs font-semibold text-rose-950 disabled:opacity-50"
                  >
                    {submitting ? 'Salvando...' : 'Tentar salvar resposta novamente'}
                  </button>
                )}
              </div>
            )}

            {/* Result Banner */}
            {result && (
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  result.isCorrect
                    ? 'bg-emerald-950/35 border-emerald-500/40'
                    : 'bg-rose-950/35 border-rose-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {result.isCorrect ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    ) : (
                      <XCircle className="h-5 w-5 text-rose-400" />
                    )}
                    <span className="text-sm font-semibold text-white">
                      {result.isCorrect ? 'Excelente resposta!' : 'Vale revisar este conceito'}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#f5c451] tabular-nums">
                    +{result.points} XP
                  </span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">{result.message}</p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={handleNext}
                    className="min-h-[38px] rounded-lg bg-white text-[#070d1c] px-4 text-xs font-semibold hover:bg-slate-200"
                  >
                    Próximo desafio
                  </button>
                </div>
              </div>
            )}
          </section>
        )
      )}
    </div>
  );
}
