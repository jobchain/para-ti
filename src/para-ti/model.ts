/**
 * Types of the "Para ti" pipeline: the query (`ParaTiQuery`), the candidate (`ParaTiCandidate`) and the reason
 * (`FeedReason`, "Why am I seeing this?"). No database ids: everything is a string.
 */
import type { ViewerInterests } from './interest.js'
import type { Candidate, ViewerSignals } from './scoring.js'

/**
 * The query: who is asking, when, and what is known about them (filled in by the query hydrators). Extend it with
 * whatever your own sources and hydrators need.
 */
export interface ParaTiQuery extends ViewerSignals {
  /** Who is asking (from a verified token) or `null` (anonymous). */
  viewerId: string | null
  now: Date
  /** Are the optional engagement signals ("Not interested", "See less of @author", qualified views) used for this ranking? */
  signals: boolean
  /** What was learned about the viewer (`learnInterests`). Only the interest model uses it; without it, nothing personal but follows. */
  interests?: ViewerInterests
}

/** A candidate: what the ranker scores, plus where each tag comes from (to explain the topic). */
export interface ParaTiCandidate extends Candidate {
  /** Topics of the post. */
  topics: readonly string[]
  /** Genres of the post. */
  genres: readonly string[]
  /** Section of the post (becomes the tag `section:<key>`). */
  section?: string
  /** The viewer marked it "Not interested" (and has not undone it). Only with signals on. */
  notInterested?: boolean
}

/** "Why am I seeing this?" codes (closed list; the client renders the text). */
export type FeedReasonCode = 'subscribed' | 'follows' | 'author_affinity' | 'topic' | 'popular' | 'recent'

export type FeedTopicKind = 'topic' | 'genre' | 'section'

export interface FeedReason {
  code: FeedReasonCode
  /** Only with `code: 'topic'`: the key exactly as it is in the data (untranslated). */
  topic?: string
  /** Only with `code: 'topic'`: where the key comes from. */
  topicKind?: FeedTopicKind
}

/** Prefix used when the section becomes a tag (so it does not collide with a topic of the same name). */
export const SECTION_TAG_PREFIX = 'section:'

/** Anonymous query: not personalised and nothing to exclude. */
export function anonymousQuery(now: Date): ParaTiQuery {
  return {
    viewerId: null,
    now,
    personalised: false,
    followed: new Set<string>(),
    subscribed: new Set<string>(),
    authorInteractions: new Map(),
    tagProfile: new Map(),
    seeLessAuthors: new Map(),
    signals: false,
  }
}

/** Topics and genres as they are (the same concept may come from both sides) and the section as `section:<key>`. */
export function tagsOf(topics: readonly string[], genres: readonly string[] | undefined, section: string | undefined): string[] {
  const tags = new Set<string>()
  for (const value of [...topics, ...(genres ?? [])]) {
    if (typeof value === 'string' && value.length > 0) {
      tags.add(value)
    }
  }
  if (typeof section === 'string' && section.length > 0) {
    tags.add(`${SECTION_TAG_PREFIX}${section}`)
  }
  return [...tags]
}
