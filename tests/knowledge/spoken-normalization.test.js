import test from 'node:test';
import assert from 'node:assert/strict';
import {speechEquivalent} from '../../client/src/voice/spokenNormalization.js';
test('harmless currency order, ampersand, program spelling, punctuation and case equivalents',()=>{
  for(const [approved,actual]of [
    ['Fee ₹20,739.','fee 20739 rupees'],['Fee ₹1,59,000.','Fee rupees 159,000.'],
    ['Electronics & Telecommunication programme','electronics and telecommunication program'],
    ['BTECH programmes','B.Tech programs'],['HSC','H.S.C.'],
    ['first year','1st year'],
    ['2026-27 (BTECH): intake 60.','2026 27 BTECH intake 60'],
    ['At least 45%.','At least 45 percent.'],['5:00 pm','5:00 p.m.']
  ])assert.equal(speechEquivalent(actual,approved),true,actual);
});
test('code grouping preserves all exact digits including leading zeros',()=>{
  const approved='DTE programme 0417424210.';
  for(const actual of ['DTE program 0417 424210','DTE programme 0 4 1 7 4 2 4 2 1 0'])assert.equal(speechEquivalent(actual,approved),true);
  for(const actual of ['DTE program 417424210','DTE program 0 4 1 7 4 2 4 2 1 1','DTE program 0417 424210 9',
    'DTE program 0417 42421','DTE program 0417.424210'])assert.equal(speechEquivalent(actual,approved),false,actual);
});
test('no fact repair, number rounding, word omission or extra speech',()=>{
  for(const [approved,actual]of [
    ['HSC subjects Physics','HSE subjects Physics'],['HSC','H.S.E.'],['Intake 60','Intake 160'],['Intake 60','Intake 6 0'],
    ['Fee ₹20,739','Fee 21000 rupees'],['Fee ₹20,739','Fee 20739'],['Fee ₹20,739','Fee 20739 dollars'],
    ['Fee ₹20,739','Fee rupees 20739 rupees'],['At least 45%','At least 45'],['At least 45%','At least 4.5 percent'],
    ['Code 0417424210','Code 417424210'],['2026-27','2027'],['15 September 2026','16 September 2026'],
    ['first year','2nd year'],
    ['5:00 pm Asia/Kolkata','5:00 am Asia/Kolkata'],['5:00 pm','5:00 pm PLM'],
    ['Intake 60','Intake 60 guaranteed admission'],['45','-45']
  ])assert.equal(speechEquivalent(actual,approved),false,actual);
});
