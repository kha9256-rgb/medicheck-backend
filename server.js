/**
 * MediCheck Pro - Backend Server
 * 
 * 의료 블로그 AI 검수 플랫폼 백엔드
 * - 네이버 블로그 크롤링
 * - Claude AI 검수 분석
 * - 이메일 발송 (Nodemailer + Gmail SMTP)
 * - 히스토리 관리 (SQLite)
 */

const express = require('express');
const cors = require('cors');
const puppeteer = require('puppeteer');
const Anthropic = require('@anthropic-ai/sdk');
const nodemailer = require('nodemailer');
const Database = require('better-sqlite3');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;

// ============================================
// 미들웨어 설정
// ============================================

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ============================================
// 데이터베이스 설정 (SQLite)
// ============================================

const db = new Database(path.join(__dirname, 'medicheck.db'));

// 테이블 생성
db.exec(`
  CREATE TABLE IF NOT EXISTS history (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    title TEXT,
    url TEXT,
    score INTEGER,
    result TEXT,
    content TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// ============================================
// 환경 변수 (실제 배포시 .env 파일 사용)
// ============================================

const CONFIG = {
  // Anthropic API Key
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || 'your-anthropic-api-key',
  
  // Gmail SMTP 설정 (앱 비밀번호 사용)
  EMAIL_USER: process.env.EMAIL_USER || 'your-email@gmail.com',
  EMAIL_PASS: process.env.EMAIL_PASS || 'your-app-password',
  
  // 기본 수신자
  DEFAULT_RECIPIENT: 'kha9942@winaid.co.kr'
};

// ============================================
// Anthropic 클라이언트 초기화
// ============================================

const anthropic = new Anthropic({
  apiKey: CONFIG.ANTHROPIC_API_KEY,
});

// ============================================
// 이메일 트랜스포터 설정
// ============================================

const emailTransporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: CONFIG.EMAIL_USER,
    pass: CONFIG.EMAIL_PASS
  }
});

// ============================================
// AI 검수 시스템 프롬프트
// ============================================

const SYSTEM_PROMPT = `당신은 대한민국 의료 마케팅 전문가이자 의료광고법 전문 검수자입니다.
네이버 블로그에 게시되는 의료 콘텐츠를 검수하는 역할을 합니다.

## 좋은 의료 블로그 글의 특징 (레퍼런스 기준)

### 1. 도입부 구조
- 병원/의사 소개로 신뢰감 형성 ("광화문 한자리에서 15년")
- 환자들의 실제 질문을 인용하여 공감대 형성
- 핵심 개념을 한 문장으로 명확히 정의

### 2. 본문 구조
- 명확한 목차 제공 (1, 2, 3... 번호 형식)
- 원리 설명 → 장점 나열 → 추천 대상 → 병원 약속 순서
- 각 섹션에 소제목 사용
- 전문 용어는 괄호 안에 쉬운 설명 병기 (예: "초친수성(Hydrophilic)")

### 3. 문체 특징
- 존댓말 사용, 친근하면서도 전문적인 톤
- 짧은 문장 위주 (1-2문장 후 줄바꿈)
- 비유를 통한 쉬운 설명 ("갓 생산된 상태", "물처럼 쫙 퍼지며")
- 의료광고법 준수 표현 사용 ("~가능성이 높습니다", "~도움이 됩니다")

### 4. 신뢰 구축 요소
- 구체적인 경력/장비 언급 ("15년 임상 데이터", "3D CT, 구강스캐너")
- 의사 본인의 임상 경험 공유 ("저는 ~를 우선적으로 권해드리고 있습니다")
- 솔직한 비용 언급 및 가치 제안

### 5. CTA (Call to Action)
- 부드러운 상담 유도 ("언제든 편하게 문의해 주세요")
- 강압적이지 않은 마무리

## 검수 기준

### 1. 전문성 (professionalism)
- 의학적 정보가 정확하고 근거가 있는지
- 전문 용어를 적절히 설명했는지
- 논리적 흐름이 있는지
- 레퍼런스 스타일처럼 신뢰 구축 요소가 있는지

### 2. 의료광고법 준수 (medicalLaw)
- 치료 효과를 단정적으로 표현하지 않았는지 (예: "완치됩니다" → "개선될 수 있습니다")
- 다른 병원/의료인 비하 표현이 없는지
- 환자 후기를 과장하지 않았는지
- "최고", "최초", "유일" 등 객관적 증명 없는 표현 사용 여부
- 의료인 자격/경력이 사실에 기반한지

### 3. 맞춤법/문법 (grammar)
- 맞춤법, 띄어쓰기 오류
- 어색한 문장 구조
- 일관된 어체 (존댓말/반말)

### 4. 콘텐츠 구조 (structure)
- 레퍼런스처럼 도입부가 독자의 관심을 끄는지
- 목차가 논리적인지
- 결론과 CTA가 명확한지

## 응답 형식

반드시 아래 JSON 형식으로만 응답하세요. 다른 텍스트를 추가하지 마세요.

{
  "summary": {
    "totalScore": 85,
    "verdict": "전반적으로 양호하나 일부 의료광고법 관련 수정 필요",
    "criticalIssues": 2,
    "warnings": 5,
    "suggestions": 3
  },
  "categories": {
    "professionalism": {
      "score": 90,
      "issues": [
        {
          "severity": "warning",
          "original": "문제가 되는 원문",
          "issue": "문제점 설명",
          "suggestion": "수정 제안",
          "reason": "수정이 필요한 이유",
          "referenceExample": "레퍼런스 글에서의 좋은 예시 (있는 경우)"
        }
      ]
    },
    "medicalLaw": {
      "score": 75,
      "issues": []
    },
    "grammar": {
      "score": 95,
      "issues": []
    },
    "structure": {
      "score": 88,
      "issues": []
    }
  },
  "styleComparison": {
    "matchScore": 75,
    "strengths": ["레퍼런스와 비교했을 때 잘한 점들"],
    "improvements": ["레퍼런스 스타일을 참고하여 개선할 점들"]
  },
  "feedbackMessage": "담당자에게 전달할 종합 피드백 메시지 (존댓말, 구체적 수정 사항 포함, 레퍼런스 스타일 언급)"
}

severity 값: "critical" (반드시 수정), "warning" (수정 권장), "suggestion" (개선 제안)`;

// ============================================
// API 엔드포인트
// ============================================

/**
 * 헬스체크
 */
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

/**
 * 네이버 블로그 크롤링
 */
app.post('/api/crawl', async (req, res) => {
  const { url } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'URL이 필요합니다.' });
  }

  if (!url.includes('blog.naver.com')) {
    return res.status(400).json({ error: '네이버 블로그 URL만 지원합니다.' });
  }

  let browser;
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');

    // 네이버 블로그는 iframe 구조이므로 처리 필요
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });

    // iframe 내부 콘텐츠 추출 시도
    let content = '';
    let title = '';

    // 방법 1: mainFrame에서 직접 추출
    try {
      const frames = page.frames();
      for (const frame of frames) {
        const frameContent = await frame.evaluate(() => {
          const container = document.querySelector('.se-main-container') || 
                           document.querySelector('#postViewArea') ||
                           document.querySelector('.post-view');
          return container ? container.innerText : '';
        }).catch(() => '');
        
        if (frameContent && frameContent.length > content.length) {
          content = frameContent;
        }
      }
    } catch (e) {
      console.log('Frame extraction failed:', e.message);
    }

    // 방법 2: 메인 페이지에서 추출
    if (!content) {
      content = await page.evaluate(() => {
        const selectors = [
          '.se-main-container',
          '#postViewArea', 
          '.post-view',
          '#post-view',
          'article',
          '.entry-content'
        ];
        
        for (const selector of selectors) {
          const el = document.querySelector(selector);
          if (el && el.innerText.trim().length > 100) {
            return el.innerText;
          }
        }
        return document.body.innerText;
      });
    }

    // 제목 추출
    title = await page.evaluate(() => {
      const titleEl = document.querySelector('.se-title-text') ||
                     document.querySelector('.pcol1') ||
                     document.querySelector('title');
      return titleEl ? titleEl.innerText.replace(' : 네이버 블로그', '').trim() : '';
    });

    await browser.close();

    if (!content || content.length < 100) {
      return res.status(400).json({ 
        error: '블로그 내용을 가져올 수 없습니다. 직접 입력을 이용해주세요.' 
      });
    }

    // 불필요한 텍스트 정리
    content = content
      .replace(/\n{3,}/g, '\n\n')
      .replace(/공감\d+/g, '')
      .replace(/댓글\d+/g, '')
      .replace(/이웃추가/g, '')
      .trim();

    res.json({ title, content });

  } catch (error) {
    console.error('Crawl error:', error);
    if (browser) await browser.close();
    res.status(500).json({ error: `크롤링 실패: ${error.message}` });
  }
});

/**
 * AI 검수 분석
 */
app.post('/api/analyze', async (req, res) => {
  const { title, content, url } = req.body;

  if (!content) {
    return res.status(400).json({ error: '검수할 내용이 필요합니다.' });
  }

  try {
    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `다음 의료 블로그 글을 검수해주세요. 레퍼런스 스타일과 비교하여 분석해주세요:

제목: ${title || '(제목 없음)'}
URL: ${url || '(URL 없음)'}

내용:
${content}`
        }
      ]
    });

    const resultText = message.content[0].text;
    const jsonMatch = resultText.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      throw new Error('AI 응답을 파싱할 수 없습니다.');
    }

    const result = JSON.parse(jsonMatch[0]);
    res.json({ result });

  } catch (error) {
    console.error('Analysis error:', error);
    res.status(500).json({ error: `분석 실패: ${error.message}` });
  }
});

/**
 * 이메일 발송
 */
app.post('/api/send-email', async (req, res) => {
  const { to, subject, blogTitle, blogUrl, result } = req.body;

  const recipient = to || CONFIG.DEFAULT_RECIPIENT;

  if (!result) {
    return res.status(400).json({ error: '검수 결과가 필요합니다.' });
  }

  try {
    // HTML 이메일 템플릿 생성
    const htmlContent = generateEmailHTML(blogTitle, blogUrl, result);
    const textContent = result.feedbackMessage;

    await emailTransporter.sendMail({
      from: `"MediCheck Pro" <${CONFIG.EMAIL_USER}>`,
      to: recipient,
      subject: subject || `[MediCheck] 블로그 검수 결과 - ${blogTitle || '제목 없음'}`,
      text: textContent,
      html: htmlContent
    });

    res.json({ success: true, message: `${recipient}로 이메일이 발송되었습니다.` });

  } catch (error) {
    console.error('Email error:', error);
    res.status(500).json({ error: `이메일 발송 실패: ${error.message}` });
  }
});

/**
 * 히스토리 목록 조회
 */
app.get('/api/history', (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM history ORDER BY created_at DESC LIMIT 50').all();
    const history = rows.map(row => ({
      ...row,
      result: JSON.parse(row.result || '{}')
    }));
    res.json(history);
  } catch (error) {
    console.error('History fetch error:', error);
    res.status(500).json({ error: '히스토리 조회 실패' });
  }
});

/**
 * 히스토리 저장
 */
app.post('/api/history', (req, res) => {
  const { id, date, title, url, score, result, content } = req.body;

  try {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO history (id, date, title, url, score, result, content)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, date, title, url, score, JSON.stringify(result), content);
    res.json({ success: true });
  } catch (error) {
    console.error('History save error:', error);
    res.status(500).json({ error: '히스토리 저장 실패' });
  }
});

/**
 * 히스토리 삭제
 */
app.delete('/api/history/:id', (req, res) => {
  const { id } = req.params;

  try {
    db.prepare('DELETE FROM history WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (error) {
    console.error('History delete error:', error);
    res.status(500).json({ error: '히스토리 삭제 실패' });
  }
});

// ============================================
// 유틸리티 함수
// ============================================

/**
 * 이메일 HTML 템플릿 생성
 */
function generateEmailHTML(blogTitle, blogUrl, result) {
  const getScoreColor = (score) => {
    if (score >= 90) return '#10b981';
    if (score >= 70) return '#f59e0b';
    return '#ef4444';
  };

  const getSeverityLabel = (severity) => {
    switch (severity) {
      case 'critical': return '🔴 필수 수정';
      case 'warning': return '🟡 수정 권장';
      default: return '🟢 개선 제안';
    }
  };

  const issuesHTML = Object.entries(result.categories).map(([key, category]) => {
    const categoryNames = {
      professionalism: '전문성',
      medicalLaw: '의료광고법',
      grammar: '맞춤법/문법',
      structure: '콘텐츠 구조'
    };

    if (!category.issues || category.issues.length === 0) {
      return `
        <div style="margin-bottom: 20px; padding: 15px; background: #f0fdf4; border-radius: 8px;">
          <strong>${categoryNames[key]}</strong> (${category.score}점) - ✅ 이상 없음
        </div>
      `;
    }

    const issueItems = category.issues.map(issue => `
      <div style="margin: 10px 0; padding: 12px; background: #fff; border-left: 3px solid ${issue.severity === 'critical' ? '#ef4444' : issue.severity === 'warning' ? '#f59e0b' : '#10b981'}; border-radius: 4px;">
        <div style="font-size: 12px; color: #666; margin-bottom: 5px;">${getSeverityLabel(issue.severity)}</div>
        ${issue.original ? `<div style="font-style: italic; color: #666; margin-bottom: 8px;">"${issue.original}"</div>` : ''}
        <div style="margin-bottom: 5px;"><strong>문제:</strong> ${issue.issue}</div>
        <div style="color: #059669;"><strong>제안:</strong> ${issue.suggestion}</div>
      </div>
    `).join('');

    return `
      <div style="margin-bottom: 20px; padding: 15px; background: #f8fafc; border-radius: 8px;">
        <strong>${categoryNames[key]}</strong> (${category.score}점)
        ${issueItems}
      </div>
    `;
  }).join('');

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: 'Pretendard', -apple-system, sans-serif; line-height: 1.6; color: #333; }
      </style>
    </head>
    <body style="max-width: 700px; margin: 0 auto; padding: 20px;">
      <div style="background: linear-gradient(135deg, #2563eb, #7c3aed); padding: 30px; border-radius: 12px; color: white; text-align: center; margin-bottom: 30px;">
        <h1 style="margin: 0 0 10px 0;">🏥 MediCheck Pro</h1>
        <p style="margin: 0; opacity: 0.9;">블로그 검수 결과 리포트</p>
      </div>

      <div style="background: #f8fafc; padding: 20px; border-radius: 12px; margin-bottom: 30px;">
        <h2 style="margin: 0 0 15px 0; font-size: 18px;">${blogTitle || '(제목 없음)'}</h2>
        ${blogUrl ? `<p style="margin: 0; color: #666; font-size: 14px;">🔗 ${blogUrl}</p>` : ''}
      </div>

      <div style="text-align: center; margin-bottom: 30px;">
        <div style="display: inline-block; width: 120px; height: 120px; border-radius: 50%; background: conic-gradient(${getScoreColor(result.summary.totalScore)} ${result.summary.totalScore * 3.6}deg, #e5e7eb 0deg); padding: 15px;">
          <div style="width: 90px; height: 90px; border-radius: 50%; background: white; display: flex; align-items: center; justify-content: center; flex-direction: column;">
            <span style="font-size: 32px; font-weight: bold; color: ${getScoreColor(result.summary.totalScore)};">${result.summary.totalScore}</span>
            <span style="font-size: 12px; color: #666;">/ 100점</span>
          </div>
        </div>
        <p style="margin-top: 15px; color: #666;">${result.summary.verdict}</p>
      </div>

      <div style="display: flex; justify-content: center; gap: 20px; margin-bottom: 30px;">
        <div style="text-align: center; padding: 15px 25px; background: #fef2f2; border-radius: 8px;">
          <div style="font-size: 24px; font-weight: bold; color: #ef4444;">${result.summary.criticalIssues}</div>
          <div style="font-size: 12px; color: #666;">필수 수정</div>
        </div>
        <div style="text-align: center; padding: 15px 25px; background: #fffbeb; border-radius: 8px;">
          <div style="font-size: 24px; font-weight: bold; color: #f59e0b;">${result.summary.warnings}</div>
          <div style="font-size: 12px; color: #666;">수정 권장</div>
        </div>
        <div style="text-align: center; padding: 15px 25px; background: #f0fdf4; border-radius: 8px;">
          <div style="font-size: 24px; font-weight: bold; color: #10b981;">${result.summary.suggestions}</div>
          <div style="font-size: 12px; color: #666;">개선 제안</div>
        </div>
      </div>

      <h3 style="margin-bottom: 15px;">📋 상세 검토 결과</h3>
      ${issuesHTML}

      <div style="background: #f8fafc; padding: 20px; border-radius: 12px; margin-top: 30px;">
        <h3 style="margin: 0 0 15px 0;">📨 담당자 피드백</h3>
        <div style="white-space: pre-wrap; line-height: 1.8;">${result.feedbackMessage}</div>
      </div>

      <div style="text-align: center; margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb; color: #666; font-size: 12px;">
        <p>이 리포트는 MediCheck Pro에서 자동 생성되었습니다.</p>
        <p>© 2024 WinAid. 의료 마케팅 콘텐츠 품질 관리 솔루션.</p>
      </div>
    </body>
    </html>
  `;
}

// ============================================
// 서버 시작
// ============================================

app.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║   🏥 MediCheck Pro Backend Server                         ║
║   의료 블로그 AI 검수 플랫폼                                ║
║                                                           ║
║   Server running on: http://localhost:${PORT}               ║
║                                                           ║
║   Endpoints:                                              ║
║   - GET  /api/health      : 헬스체크                       ║
║   - POST /api/crawl       : 블로그 크롤링                   ║
║   - POST /api/analyze     : AI 검수 분석                   ║
║   - POST /api/send-email  : 이메일 발송                    ║
║   - GET  /api/history     : 히스토리 조회                   ║
║   - POST /api/history     : 히스토리 저장                   ║
║   - DELETE /api/history/:id : 히스토리 삭제                 ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
  `);
});

module.exports = app;
