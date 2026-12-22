
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "day_entries": {
                  Row: {
                    "created_at": string,"date": string,"description_snapshot": string,"done": boolean,"done_at": string | null,"effort": Database["public"]['Enums']["day_effort"] | null,"id": string,"note": string | null,"plan_step_id": string | null,"skip_reason": Database["public"]['Enums']["skip_reason"] | null,"task_id": string,"timer_elapsed_sec": number,"timer_notified_at": string | null,"timer_started_at": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"date": string,"description_snapshot": string,"done"?: boolean,"done_at"?: string | null,"effort"?: Database["public"]['Enums']["day_effort"] | null,"id"?: string,"note"?: string | null,"plan_step_id"?: string | null,"skip_reason"?: Database["public"]['Enums']["skip_reason"] | null,"task_id": string,"timer_elapsed_sec"?: number,"timer_notified_at"?: string | null,"timer_started_at"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"date"?: string,"description_snapshot"?: string,"done"?: boolean,"done_at"?: string | null,"effort"?: Database["public"]['Enums']["day_effort"] | null,"id"?: string,"note"?: string | null,"plan_step_id"?: string | null,"skip_reason"?: Database["public"]['Enums']["skip_reason"] | null,"task_id"?: string,"timer_elapsed_sec"?: number,"timer_notified_at"?: string | null,"timer_started_at"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "day_entries_step_fk"
      columns: ["plan_step_id","user_id"]
isOneToOne: false
      referencedRelation: "plan_steps"
      referencedColumns: ["id","user_id"]
    },{
      foreignKeyName: "day_entries_task_fk"
      columns: ["task_id","user_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"notification_settings": {
                  Row: {
                    "created_at": string,"daily_enabled": boolean,"daily_time": string,"last_daily_sent_on": string | null,"test_requested_at": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"daily_enabled"?: boolean,"daily_time"?: string,"last_daily_sent_on"?: string | null,"test_requested_at"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"daily_enabled"?: boolean,"daily_time"?: string,"last_daily_sent_on"?: string | null,"test_requested_at"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"oauth_client_approvals": {
                  Row: {
                    "client_id": string,"decided_at": string,"decided_by": string | null,"status": Database["public"]['Enums']["approval_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"decided_at"?: string,"decided_by"?: string | null,"status": Database["public"]['Enums']["approval_status"]
                  }
                  Update: {
                    "client_id"?: string,"decided_at"?: string,"decided_by"?: string | null,"status"?: Database["public"]['Enums']["approval_status"]
                  }
                  Relationships: [
                    
                  ]
                },"pauses": {
                  Row: {
                    "created_at": string,"ends_on": string | null,"id": string,"starts_on": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"ends_on"?: string | null,"id"?: string,"starts_on": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"ends_on"?: string | null,"id"?: string,"starts_on"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"plan_steps": {
                  Row: {
                    "created_at": string,"description": string,"done_at": string | null,"id": string,"plan_id": string,"position": number,"status": Database["public"]['Enums']["step_status"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description": string,"done_at"?: string | null,"id"?: string,"plan_id": string,"position": number,"status"?: Database["public"]['Enums']["step_status"],"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string,"done_at"?: string | null,"id"?: string,"plan_id"?: string,"position"?: number,"status"?: Database["public"]['Enums']["step_status"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "plan_steps_plan_fk"
      columns: ["plan_id","user_id"]
isOneToOne: false
      referencedRelation: "plans"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"plans": {
                  Row: {
                    "created_at": string,"goal": string | null,"id": string,"starts_on": string | null,"task_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"goal"?: string | null,"id"?: string,"starts_on"?: string | null,"task_id": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"goal"?: string | null,"id"?: string,"starts_on"?: string | null,"task_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "plans_task_fk"
      columns: ["task_id","user_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"decided_at": string | null,"is_admin": boolean,"status": Database["public"]['Enums']["approval_status"],"timezone": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"decided_at"?: string | null,"is_admin"?: boolean,"status"?: Database["public"]['Enums']["approval_status"],"timezone"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"decided_at"?: string | null,"is_admin"?: boolean,"status"?: Database["public"]['Enums']["approval_status"],"timezone"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"push_subscriptions": {
                  Row: {
                    "auth": string,"created_at": string,"endpoint": string,"id": string,"p256dh": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth": string,"created_at"?: string,"endpoint": string,"id"?: string,"p256dh": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "auth"?: string,"created_at"?: string,"endpoint"?: string,"id"?: string,"p256dh"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"tasks": {
                  Row: {
                    "created_at": string,"duration_min": number | null,"id": string,"is_active": boolean,"last_reminded_on": string | null,"limit_min": number | null,"remind_at": string | null,"schedule_days": (number)[],"times_per_week": number | null,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"duration_min"?: number | null,"id"?: string,"is_active"?: boolean,"last_reminded_on"?: string | null,"limit_min"?: number | null,"remind_at"?: string | null,"schedule_days"?: (number)[],"times_per_week"?: number | null,"title": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"duration_min"?: number | null,"id"?: string,"is_active"?: boolean,"last_reminded_on"?: string | null,"limit_min"?: number | null,"remind_at"?: string | null,"schedule_days"?: (number)[],"times_per_week"?: number | null,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "admin_list_oauth_clients":
{ Args: Record<PropertyKey, never>; Returns: {
              "client_id": string,"client_name": string,"client_uri": string,"created_at": string,"decided_at": string,"redirect_uris": string,"registration_type": string,"status": Database["public"]['Enums']["approval_status"]
            }[]
                           },
"admin_list_users":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"decided_at": string,"email": string,"is_admin": boolean,"status": Database["public"]['Enums']["approval_status"],"user_id": string
            }[]
                           },
"admin_set_oauth_client_status":
{ Args: { "p_client_id": string,"p_status": Database["public"]['Enums']["approval_status"] }; Returns: undefined
                           },
"admin_set_user_status":
{ Args: { "p_status": Database["public"]['Enums']["approval_status"],"p_user_id": string }; Returns: undefined
                           },
"apply_step_ops":
{ Args: { "p_ops": Json,"p_task_id": string,"p_user_id"?: string }; Returns: Json
                           },
"collect_due_pushes":
{ Args: { "p_now"?: string }; Returns: Json
                           },
"end_pause":
{ Args: { "p_user_id"?: string }; Returns: Json
                           },
"get_day":
{ Args: { "p_date"?: string,"p_user_id"?: string }; Returns: {
              "date": string,"description": string,"done": boolean,"done_at": string,"duration_min": number,"effort": Database["public"]['Enums']["day_effort"],"entry_id": string,"is_scheduled": boolean,"limit_min": number,"note": string,"plan_starts_on": string,"plan_step_id": string,"schedule_days": (number)[],"skip_reason": Database["public"]['Enums']["skip_reason"],"step_position": number,"steps_done": number,"steps_total": number,"task_id": string,"timer_elapsed_sec": number,"timer_started_at": string,"times_per_week": number,"title": string,"week_done": number
            }[]
                           },
"get_review":
{ Args: { "p_from"?: string,"p_to"?: string,"p_user_id"?: string }; Returns: Json
                           },
"get_week_streak":
{ Args: { "p_task_id": string,"p_user_id"?: string }; Returns: number
                           },
"mark_done":
{ Args: { "p_date"?: string,"p_done"?: boolean,"p_effort"?: Database["public"]['Enums']["day_effort"],"p_note"?: string,"p_task_id": string,"p_user_id"?: string }; Returns: {
              "changed": boolean,"date": string,"description": string,"done": boolean,"effort": Database["public"]['Enums']["day_effort"],"entry_id": string,"next_step_description": string,"next_step_position": number,"note": string,"step_consumed": boolean,"step_id": string,"step_position": number,"step_reverted": boolean
            }[]
                           },
"oauth_client_status":
{ Args: { "p_client_id": string }; Returns: Database["public"]['Enums']["approval_status"]
                           },
"request_test_push":
{ Args: { "p_user_id"?: string }; Returns: undefined
                           },
"save_push_subscription":
{ Args: { "p_auth": string,"p_endpoint": string,"p_p256dh": string }; Returns: string
                           },
"set_notification_settings":
{ Args: { "p_daily_enabled": boolean,"p_daily_time": string,"p_user_id"?: string }; Returns: {
              "created_at": string,
"daily_enabled": boolean,
"daily_time": string,
"last_daily_sent_on": string | null,
"test_requested_at": string | null,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "notification_settings"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_pause":
{ Args: { "p_from"?: string,"p_until"?: string,"p_user_id"?: string }; Returns: Json
                           },
"set_plan":
{ Args: { "p_goal": string,"p_starts_on"?: string,"p_steps": (string)[],"p_task_id": string,"p_user_id"?: string }; Returns: Json
                           },
"skip_day":
{ Args: { "p_date"?: string,"p_note"?: string,"p_reason"?: Database["public"]['Enums']["skip_reason"],"p_skip"?: boolean,"p_task_id": string,"p_user_id"?: string }; Returns: {
              "changed": boolean,"date": string,"description": string,"entry_id": string,"note": string,"skip_reason": Database["public"]['Enums']["skip_reason"]
            }[]
                           },
"start_timer":
{ Args: { "p_task_id": string,"p_user_id"?: string }; Returns: {
              "entry_id": string,"limit_min": number,"timer_elapsed_sec": number,"timer_started_at": string
            }[]
                           },
"stop_timer":
{ Args: { "p_task_id": string,"p_user_id"?: string }; Returns: {
              "entry_id": string,"stopped": boolean,"timer_elapsed_sec": number
            }[]
                           }
          }
          Enums: {
            "approval_status": "pending"|"approved"|"blocked","day_effort": "easy"|"normal"|"hard","skip_reason": "sick"|"rest"|"other","step_status": "pending"|"done"|"skipped"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "approval_status": ["pending", "approved", "blocked"],"day_effort": ["easy", "normal", "hard"],"skip_reason": ["sick", "rest", "other"],"step_status": ["pending", "done", "skipped"]
          }
        }
} as const
