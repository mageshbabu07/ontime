import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 25000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AssignmentSummaryInput {
  subject: string;
  title: string;
  description?: string;
  dueDate: string;
  priority: string;
}

interface ChatTurnInput {
  role: 'user' | 'model';
  text: string;
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Plan My Week endpoint using Gemini 4 Hydrogen
  function normalizeGeneratedStudyPlan(raw: unknown) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('Generated study plan was not a valid JSON object.');
    }
    const obj = raw as { summary?: unknown; days?: unknown };
    if (!Array.isArray(obj.days)) {
      throw new Error('Generated study plan did not include a days array.');
    }

    const days = obj.days.slice(0, 7).map((entry, dayIdx) => {
      const d =
        typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
      const rawTasks = Array.isArray(d.tasks) ? d.tasks : [];

      const normalizedTasks = rawTasks.map((tEntry) => {
        const t =
          typeof tEntry === 'object' && tEntry !== null
            ? (tEntry as Record<string, unknown>)
            : {};
        return {
          assignmentTitle:
            String(t.assignmentTitle ?? '').trim().slice(0, 120) || 'Study focus block',
          subject: String(t.subject ?? '').trim().slice(0, 80) || 'General',
          duration: String(t.duration ?? '').trim().slice(0, 40) || '30 min',
          tip: String(t.tip ?? '').trim().slice(0, 300),
        };
      });

      if (normalizedTasks.length > 2) {
        throw new Error(
          'Generated study plan exceeded the maximum of 2 focused study blocks per day. Please regenerate.'
        );
      }

      return {
        day: String(d.day ?? '').trim().slice(0, 40) || `Day ${dayIdx + 1}`,
        dateLabel: String(d.dateLabel ?? '').trim().slice(0, 60),
        focus: String(d.focus ?? '').trim().slice(0, 200),
        tasks: normalizedTasks,
      };
    });

    return {
      summary: String(obj.summary ?? '').trim().slice(0, 1000),
      days,
    };
  }

  app.post('/api/gemini/plan-week', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured in environment secrets.',
      });
      return;
    }

    const { assignments, studentName, currentDateIso } = req.body as {
      assignments?: AssignmentSummaryInput[];
      studentName?: string;
      currentDateIso?: string;
    };

    if (!Array.isArray(assignments) || assignments.length === 0) {
      res.status(400).json({
        error: 'Add at least one pending assignment to generate a study plan.',
      });
      return;
    }

    const sanitizedList = assignments.slice(0, 25).map((a) => ({
      subject: String(a.subject || '').slice(0, 80),
      title: String(a.title || '').slice(0, 120),
      description: String(a.description || '').slice(0, 300),
      dueDate: String(a.dueDate || '').slice(0, 40),
      priority: String(a.priority || 'medium'),
    }));

    const prompt = [
      `Student name: ${studentName || 'Student'}`,
      `Current date/time: ${currentDateIso || new Date().toISOString()}`,
      `Pending assignments (JSON):`,
      JSON.stringify(sanitizedList, null, 2),
      `Create a practical, realistic 7-day day-by-day study plan starting today that prioritizes urgent and high-priority deadlines without burning out the student. Include at most 7 days and NO MORE THAN 2 focused study blocks per day (combine related assignments into a cohesive study block when needed). Every study block must have a non-empty assignmentTitle, subject, and duration.`,
    ].join('\n\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an organized, encouraging academic study planner for college and high school students. Return a concise, actionable 7-day study schedule (maximum 7 days, maximum 2 focused study blocks per day) in valid JSON matching the requested schema. Always provide non-empty assignmentTitle, subject, and duration for every block, and keep tips short and practical.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['summary', 'days'],
            properties: {
              summary: {
                type: Type.STRING,
                description:
                  'A brief 1-2 sentence overview of the week focus and deadline strategy.',
              },
              days: {
                type: Type.ARRAY,
                maxItems: '7',
                items: {
                  type: Type.OBJECT,
                  required: ['day', 'dateLabel', 'focus', 'tasks'],
                  properties: {
                    day: {
                      type: Type.STRING,
                      description: 'Day name such as Monday or Today',
                    },
                    dateLabel: {
                      type: Type.STRING,
                      description: 'Short date label such as Dec 12',
                    },
                    focus: {
                      type: Type.STRING,
                      description: 'Short theme for the day, e.g. Calculus & Lab Prep',
                    },
                    tasks: {
                      type: Type.ARRAY,
                      maxItems: '2',
                      items: {
                        type: Type.OBJECT,
                        required: ['assignmentTitle', 'subject', 'duration', 'tip'],
                        properties: {
                          assignmentTitle: { type: Type.STRING },
                          subject: { type: Type.STRING },
                          duration: {
                            type: Type.STRING,
                            description: 'Estimated block such as 45 min or 1.5 hrs',
                          },
                          tip: {
                            type: Type.STRING,
                            description: 'One short concrete study action',
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      const plan = normalizeGeneratedStudyPlan(parsed);
      res.json({ plan });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to generate study plan.';
      const isTimeout =
        /timeout|timed out|abort|deadline-exceeded/i.test(message) ||
        (error as { code?: unknown })?.code === 'UND_ERR_HEADERS_TIMEOUT';
      const isValidationError =
        /exceeded the maximum of 2 focused study blocks/i.test(message) ||
        /was not a valid JSON object|did not include a days array/i.test(message);

      console.error('Gemini plan-week error:', error);
      if (isTimeout) {
        res.status(504).json({ error: 'Gemini request timed out. Please try again.' });
        return;
      }
      if (isValidationError) {
        res.status(422).json({ error: message });
        return;
      }
      res.status(500).json({ error: message });
    }
  });

  // Multi-turn Study Coach chatbot endpoint
  app.post('/api/gemini/chat', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured in environment secrets.',
      });
      return;
    }

    const { messages, assignments, studentName } = req.body as {
      messages?: ChatTurnInput[];
      assignments?: AssignmentSummaryInput[];
      studentName?: string;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Message history is required.' });
      return;
    }

    const latestMessage = messages[messages.length - 1];
    if (!latestMessage || latestMessage.role !== 'user' || !latestMessage.text.trim()) {
      res.status(400).json({ error: 'Latest message must be a non-empty user turn.' });
      return;
    }

    const assignmentContext = Array.isArray(assignments) && assignments.length > 0
      ? assignments
          .slice(0, 20)
          .map(
            (a) =>
              `- [${a.priority.toUpperCase()}] ${a.subject}: ${a.title} (Due: ${a.dueDate})${
                a.description ? ` — ${a.description.slice(0, 120)}` : ''
              }`
          )
          .join('\n')
      : 'No pending assignments right now.';

    const systemInstruction = [
      `You are a focused, supportive Study Coach inside the OnTime student assignment tracker app helping ${studentName || 'a student'}.`,
      `Today's date is ${new Date().toDateString()}.`,
      `Here are the student's current pending assignments:`,
      assignmentContext,
      `Help them break down tasks, beat procrastination, plan study blocks, and understand assignment workflows. Keep responses clear, well-structured, concise (under 180 words unless asked for more), and tailored to their actual assignments.`,
    ].join('\n\n');

    const history = messages.slice(0, -1).map((m) => ({
      role: m.role,
      parts: [{ text: String(m.text || '') }],
    }));

    try {
      const chat = ai.chats.create({
        model: 'gemini-4-hydrogen',
        history,
        config: {
          systemInstruction,
        },
      });

      const response = await chat.sendMessage({
        message: latestMessage.text.trim(),
      });

      res.json({
        reply: (response.text ?? '').trim() || 'I am ready to help with your study plan.',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to reach Study Coach.';
      console.error('Gemini chat error:', error);
      res.status(500).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: [
        {
          name: 'safe-vite-client-ws',
          enforce: 'post',
          transform(code, id) {
            if (!id.endsWith('/dist/client/client.mjs') && !id.endsWith('\\dist\\client\\client.mjs')) {
              return null;
            }
            let transformed = code
              .replace(
                ':${hmrPort || importMetaUrl.port}',
                '${(hmrPort || importMetaUrl.port) ? `:${hmrPort || importMetaUrl.port}` : ""}'
              )
              .replace(
                /console\.error\(`\[vite\] failed to connect to websocket\./g,
                'console.debug(`[vite] websocket disabled/unavailable.'
              )
              .replace(
                /console\.error\(`\[vite\] failed to connect to websocket \(\$\{e\}\)\. `\);\s*throw e;/g,
                'console.debug(`[vite] websocket unavailable (${e}).`);'
              );
            if (disableHmr) {
              transformed = transformed.replace(
                /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
                'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });'
              );
            }
            return transformed;
          },
        },
      ],
      server: {
        middlewareMode: true,
        port: PORT,
        ...(disableHmr ? { hmr: false, ws: false } : { hmr: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OnTime server listening on port ${PORT}`);
  });
}

void createServer();
