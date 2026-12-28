variable "name" {
  description = "Prefix of everything."
  type        = string
  default     = "virtex"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,18}[a-z0-9]$", var.name))
    error_message = "Lowercase letters, digits and hyphens, 3 to 20 characters: it becomes part of names that AWS limits to 32."
  }
}

variable "region" {
  description = "The primary region."
  type        = string
  default     = "us-east-1"
}

variable "recovery_region" {
  description = "Where everything is recovered if the primary region is lost."
  type        = string
  default     = "us-east-2"
  validation {
    condition     = var.recovery_region != var.region
    error_message = "The recovery region must be another one."
  }
}

variable "domain" {
  description = "Where people enter, such as app.example.do. The API answers on the same name."
  type        = string
}

variable "zone_id" {
  description = "The Route 53 hosted zone the domain belongs to."
  type        = string
}

variable "cidrs" {
  description = "Addresses of each region's network. They must not overlap, in case they are ever joined."
  type        = object({ primary = string, recovery = string })
  default     = { primary = "10.20.0.0/16", recovery = "10.30.0.0/16" }
}

variable "database" {
  description = "Size of PostgreSQL. `max_connections` is fixed here because the number of API replicas is checked against it."
  type = object({
    instance_class          = optional(string, "db.m7g.large")
    recovery_instance_class = optional(string)
    recovery_multi_az       = optional(bool, false)
    storage_gb              = optional(number, 100)
    max_storage_gb          = optional(number, 1000)
    max_connections         = optional(number, 400)
  })
  default = {}
}

variable "backup" {
  description = <<-EOT
    How long copies are kept. Daily ones for `daily_days`; monthly ones for `monthly_days`, by default the
    10 years the Dominican tax code asks to keep the records (Ley 11-92, art. 50, literal h).
    `lock_after_days` makes the recovery vault immutable that many days after it is applied (3 at least).
    From then on NOBODY, AWS included, can shorten it or delete a copy before its time. Null leaves a lock
    that an administrator can still lift.
    `isolated_vault_arn` is a vault of another account, which survives the loss of this one.
  EOT
  type = object({
    daily_days         = optional(number, 35)
    monthly_days       = optional(number, 3653)
    lock_after_days    = optional(number)
    isolated_vault_arn = optional(string)
  })
  default = {}
  validation {
    condition     = var.backup.lock_after_days == null ? true : var.backup.lock_after_days >= 3
    error_message = "AWS asks for at least 3 days before a lock becomes permanent."
  }
}

variable "secret_versions" {
  description = <<-EOT
    Raising a number creates new values for that group of secrets (README.md says what each one brings).
    The keys that encrypt data are not here: a new value has to live beside the one before for a while, and
    a number would lose that one (docs/operacion/rotacion-del-secreto-de-cifrado.md).
  EOT
  type = object({
    sessions = optional(number, 1)
    database = optional(number, 1)
    platform = optional(number, 1)
  })
  default = {}
}

variable "alert_emails" {
  description = "Who is told when something fails. Each address confirms its subscription."
  type        = list(string)
  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "At least one: an alarm nobody receives is no alarm."
  }
}

variable "log_retention_days" {
  type    = number
  default = 400
}
