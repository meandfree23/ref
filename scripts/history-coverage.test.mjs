import test from 'node:test'
import assert from 'node:assert/strict'
import {gaps,restore} from './history-coverage.mjs'
import {identityKeySet} from './reference-identity.mjs'
const item=n=>({url:'https://example.com/news/'+n,date:'2026-06-17T15:00:00Z',titleKo:'저장된 기사 제목 번호 '+n,summaryKo:'저장된 원문 요약 '+n})
test('KST start, partial date, absent day and overfull day',()=>{
 const a=Array.from({length:14},(_,i)=>item(i))
 assert.deepEqual(gaps(a,'2026-06-18','2026-06-19').map(g=>g.missing),[1,15])
 assert.equal(gaps([...a,item(14),item(15)],'2026-06-18','2026-06-18')[0].count,16)
})
test('restore missing original only once, excluding cross-tab duplicates',()=>{
 const a=Array.from({length:14},(_,i)=>item(i)),used=identityKeySet([...a,item(14)])
 const previous=[item(14),{...item(16),summaryKo:''},item(15)]
 assert.equal(restore('updates',a,previous,used,'2026-06-18').length,1)
 assert.deepEqual(a[14],item(15))
 assert.equal(restore('updates',a,previous,used,'2026-06-18').length,0)
})
