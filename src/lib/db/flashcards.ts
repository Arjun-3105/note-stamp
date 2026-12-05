import { supabaseServer, TABLES, mapDoc } from '@/lib/supabase-server';

export interface Flashcard {
  id?: string;
  /** 'cloze' cards keep {{c1::...}} markup in `front`; `back` is extra context. */
  type?: 'basic' | 'cloze';
  front?: string;
  back?: string;
  title?: string;
  concept?: string;
  explanation?: string;
  example?: string;
  checkpoint?: string;
  /** Legacy alias of startSeconds. */
  timestamp?: number;
  confidenceScore?: number;
  verified?: boolean;
  chunkIndex?: number;
  chunkLabel?: string;
  pageStart?: number;
  pageEnd?: number;
  startSeconds?: number;
  reviewCardId?: string;
}

export interface FlashcardSet {
  $id: string;
  sourceId: string;
  userId: string;
  cards: string; // JSON stringified Flashcard[]
  promptVersion: string;
  model: string;
  generatedAt: string;
}

export interface CreateFlashcardSetInput {
  sourceId: string;
  userId: string;
  cards: Flashcard[];
  promptVersion: string;
  model: string;
}

export async function createFlashcardSet(data: CreateFlashcardSetInput): Promise<FlashcardSet> {
  const { data: doc, error } = await supabaseServer
    .from(TABLES.FLASHCARD_SETS)
    .insert({
      sourceId: data.sourceId,
      userId: data.userId,
      cards: JSON.stringify(data.cards),
      promptVersion: data.promptVersion,
      model: data.model,
      generatedAt: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create flashcard set: ${error.message}`);
  return mapDoc<FlashcardSet>(doc);
}

export async function getFlashcardSet(setId: string): Promise<FlashcardSet | null> {
  try {
    const { data, error } = await supabaseServer
      .from(TABLES.FLASHCARD_SETS)
      .select('*')
      .eq('id', setId)
      .maybeSingle();

    if (error || !data) return null;
    return mapDoc<FlashcardSet>(data);
  } catch {
    return null;
  }
}

export async function getFlashcardSetBySource(sourceId: string, userId?: string): Promise<FlashcardSet | null> {
  try {
    let query = supabaseServer
      .from(TABLES.FLASHCARD_SETS)
      .select('*')
      .eq('sourceId', sourceId);
    if (userId) query = query.eq('userId', userId);
    const { data, error } = await query
      .order('generatedAt', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) return null;
    return mapDoc<FlashcardSet>(data);
  } catch {
    return null;
  }
}

export function parseFlashcards(set: FlashcardSet): Flashcard[] {
  try {
    return JSON.parse(set.cards);
  } catch {
    return [];
  }
}

export async function deleteFlashcardSet(setId: string): Promise<void> {
  const { error } = await supabaseServer
    .from(TABLES.FLASHCARD_SETS)
    .delete()
    .eq('id', setId);

  if (error) throw new Error(`Failed to delete flashcard set: ${error.message}`);
}
