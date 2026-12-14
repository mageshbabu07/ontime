export type Priority = 'low' | 'medium' | 'high';

export type DeadlineStatus = 'overdue' | 'due_soon' | 'safe' | 'completed';

export type AssignmentFilter = 'all' | 'pending' | 'completed';

export interface StudentUser {
  uid: string;
  name: string;
  username?: string;
  email: string;
  phone?: string;
  verified?: boolean;
  authProvider: 'local' | 'google';
}

export interface LocalUserRecord {
  uid: string;
  name: string;
  username?: string;
  email: string;
  phone?: string;
  verified?: boolean;
  passwordHash: string;
  createdAt: string;
}

export interface Assignment {
  id: string;
  userId: string;
  subject: string;
  title: string;
  description: string;
  dueDate: string;
  priority: Priority;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AssignmentFormInput {
  subject: string;
  title: string;
  description: string;
  dueDate: string;
  priority: Priority;
}

export interface AssignmentFormErrors {
  subject?: string;
  title?: string;
  description?: string;
  dueDate?: string;
  priority?: string;
}

export interface AuthFormErrors {
  username?: string;
  phone?: string;
  email?: string;
  password?: string;
  verificationCode?: string;
}

export interface StudyPlanTask {
  assignmentTitle: string;
  subject: string;
  duration: string;
  tip: string;
}

export interface StudyPlanDay {
  day: string;
  dateLabel: string;
  focus: string;
  tasks: StudyPlanTask[];
}

export interface StudyPlanResponse {
  summary: string;
  days: StudyPlanDay[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}
