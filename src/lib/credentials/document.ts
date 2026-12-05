/**
 * The credential document minted for a badge: ERC-721 metadata with an
 * embedded Open Badges 3.0-style achievement credential. Hashing a canonical
 * JSON form gives a stable fingerprint stored in the DB and the metadata.
 */
import { keccak256, toUtf8Bytes } from 'ethers';

export interface CredentialInput {
  badgeId: string;
  title: string;
  skill: string;
  type: string;
  score: number;
  issuedOn: string;
  recipientWallet: string;
  appUrl: string;
  issuerName: string;
  evidence: {
    quizAttemptId?: string;
    quizId?: string;
    questionCount?: number;
    repoUrl?: string;
    commitSha?: string;
    repoScore?: number;
  };
}

/** JSON with object keys sorted recursively, so equal content hashes equal. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function credentialHash(credential: unknown): string {
  return keccak256(toUtf8Bytes(canonicalJson(credential)));
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

export function credentialSvg(title: string, score: number, issuedOn: string): string {
  const t = escapeXml(title.length > 38 ? `${title.slice(0, 37)}…` : title);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="600" height="600" rx="40" fill="url(#g)"/><circle cx="300" cy="230" r="110" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="10"/><text x="300" y="255" font-family="Helvetica,Arial,sans-serif" font-size="72" font-weight="700" fill="#fff" text-anchor="middle">${score}%</text><text x="300" y="420" font-family="Helvetica,Arial,sans-serif" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">${t}</text><text x="300" y="470" font-family="Helvetica,Arial,sans-serif" font-size="20" fill="#e0e7ff" text-anchor="middle">LearnLoop verified credential · ${escapeXml(issuedOn.slice(0, 10))}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

export function buildCredentialDocument(input: CredentialInput) {
  const verifyUrl = `${input.appUrl.replace(/\/+$/, '')}/verify/${input.badgeId}`;
  const evidence: Array<Record<string, unknown>> = [];
  if (input.evidence.quizAttemptId) {
    evidence.push({
      type: ['Evidence'],
      name: 'Server-graded certification quiz',
      id: `urn:learnloop:quiz-attempt:${input.evidence.quizAttemptId}`,
      description: `${input.evidence.questionCount ?? '?'} questions graded against a server-held answer key.`,
    });
  }
  if (input.evidence.repoUrl) {
    evidence.push({
      type: ['Evidence'],
      name: 'Practical repository assessment',
      id: input.evidence.commitSha ? `${input.evidence.repoUrl}/tree/${input.evidence.commitSha}` : input.evidence.repoUrl,
      description: `Assessed at commit ${input.evidence.commitSha ?? 'unknown'} with score ${input.evidence.repoScore ?? '?'}.`,
    });
  }

  const credential = {
    '@context': ['https://www.w3.org/ns/credentials/v2', 'https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json'],
    type: ['VerifiableCredential', 'OpenBadgeCredential'],
    id: `urn:learnloop:badge:${input.badgeId}`,
    name: input.title,
    issuer: { id: input.appUrl, type: ['Profile'], name: input.issuerName },
    validFrom: input.issuedOn,
    credentialSubject: {
      type: ['AchievementSubject'],
      id: `did:pkh:eip155:${input.recipientWallet}`,
      achievement: {
        id: `urn:learnloop:achievement:${input.type}:${input.skill.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        type: ['Achievement'],
        name: input.skill,
        criteria: {
          narrative: `Scored at least 80% on a server-graded certification quiz${input.evidence.repoUrl ? ' and passed a practical repository assessment' : ''}.`,
        },
      },
      result: [{ type: ['Result'], value: String(input.score) }],
    },
    evidence,
  };

  const hash = credentialHash(credential);
  const metadata = {
    name: input.title,
    description: `${input.skill} — ${input.type} credential issued by ${input.issuerName}. Score ${input.score}/100. Verify at ${verifyUrl}`,
    image: credentialSvg(input.title, input.score, input.issuedOn),
    external_url: verifyUrl,
    attributes: [
      { trait_type: 'Skill', value: input.skill },
      { trait_type: 'Type', value: input.type },
      { trait_type: 'Score', value: input.score, max_value: 100 },
      { trait_type: 'Issued', value: input.issuedOn.slice(0, 10) },
      { trait_type: 'Credential Hash', value: hash },
    ],
    credential,
    credentialHash: hash,
  };
  return { metadata, credential, hash, verifyUrl };
}
