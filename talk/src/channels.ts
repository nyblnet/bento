// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How the channels of a talk are ORGANISED for one reader: which group of the
// sidebar each is in, and what the channel browser lists. Pure functions over
// the document; sidebar.ts puts them on screen, scripts/test-talk-model.ts
// holds them.
//
// Nothing here is written into the talk. Starred is the reader's (viewer.ts);
// archived is the talk's (model.ts rule 7) and is only read here.

import { archiveOf, type Channel, type TalkDoc } from './model.ts'

export interface SidebarGroups {
  /** starred by this reader and not archived, in the talk's order */
  starred: Channel[]
  /** the rest of the open channels, in the talk's order */
  channels: Channel[]
  /** archived, starred or not, in the talk's order */
  archived: Channel[]
}

/** Split the channels into the sidebar's three groups. An archived channel is
 *  in Archived even when it is starred: archiving takes it out of the list for
 *  everyone, and the star comes back with it when it is unarchived. */
export function sidebarGroups(doc: TalkDoc, starred: (channelId: string) => boolean): SidebarGroups {
  const out: SidebarGroups = { starred: [], channels: [], archived: [] }
  for (const c of doc.channels) {
    if (archiveOf(c)) out.archived.push(c)
    else if (starred(c.id)) out.starred.push(c)
    else out.channels.push(c)
  }
  return out
}

export interface ChannelInfo {
  channel: Channel
  /** messages in the channel */
  count: number
  /** the newest message's time (its sender's clock), 0 when no message has
   *  one a Date can hold (a peer's clock is a claim: NaN, negative, 1e300) */
  last: number
  archived: boolean
}

/** A clock a Date can show: after 1970 and before the year 275760. Anything
 *  else would sort a channel first and print "Invalid Date" or 1970. */
const dated = (at: unknown): at is number =>
  typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= 8.64e15

/** Every channel with what the browser shows of it, the most recently active
 *  first. Equal activity (two empty channels) keeps the talk's order, so the
 *  list is the same on every copy of one file. */
export function channelInfos(doc: TalkDoc): ChannelInfo[] {
  const list = doc.channels.map((channel, i) => {
    let last = 0
    for (const m of channel.messages) if (dated(m.at) && m.at > last) last = m.at
    return { i, info: { channel, count: channel.messages.length, last, archived: !!archiveOf(channel) } }
  })
  list.sort((a, b) => b.info.last - a.info.last || a.i - b.i)
  return list.map((x) => x.info)
}

/** The channels whose name or topic contains every word of `query`, ignoring
 *  case and a leading `#`. An empty query keeps them all. */
export function filterChannels(list: ChannelInfo[], query: string): ChannelInfo[] {
  const words = query.toLowerCase().replace(/(^|\s)#+/g, '$1').split(/\s+/).filter(Boolean)
  if (!words.length) return list
  return list.filter(({ channel }) => {
    const hay = (channel.name + '\n' + (typeof channel.topic === 'string' ? channel.topic : '')).toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}
