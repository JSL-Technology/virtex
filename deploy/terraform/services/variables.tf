variable "region" {
  description = "Which of the two regions of `foundation` this is."
  type        = string
}

variable "state" {
  description = "Where the state of the other stacks is: the output `backend` of `bootstrap`."
  type        = object({ bucket = string, region = string })
}

variable "serving" {
  description = "Whether the services run here. In one region at a time: two would write to two databases."
  type        = bool
}

variable "images" {
  description = "The images of the version, each by its digest: a tag can be moved, and a way back needs to name exactly what ran."
  type        = object({ api = string, api-migrate = string, web = string, ai-engine = string, antivirus = string })
  validation {
    condition     = alltrue([for image in values(var.images) : can(regex("@sha256:[0-9a-f]{64}$", image))])
    error_message = "Each image must end in @sha256: and its 64 digits, as the version's GitHub release gives it."
  }
}

variable "api" {
  description = "Size and number of the API. `pool_size` is the connections of each replica to PostgreSQL."
  type = object({
    cpu       = optional(number, 1024)
    memory    = optional(number, 2048)
    min       = optional(number, 2)
    max       = optional(number, 8)
    pool_size = optional(number, 20)
  })
  default = {}
  validation {
    condition     = var.api.min >= 2 && var.api.max >= var.api.min
    error_message = "At least two replicas: with one, a zone or a deployment that fails leaves nobody serving."
  }
}

variable "antivirus" {
  description = "What the antivirus beside each replica of the API may use. ClamAV holds its signatures in memory, twice while it loads new ones: less than 3 GiB and it is ended in the middle of a day."
  type        = object({ cpu = optional(number, 1024), memory = optional(number, 3072) })
  default     = {}
  validation {
    condition     = var.antivirus.memory >= 3072
    error_message = "ClamAV needs 3072 MiB while it changes its signatures."
  }
}

variable "web" {
  type    = object({ cpu = optional(number, 256), memory = optional(number, 512), count = optional(number, 2) })
  default = {}
}

variable "engine" {
  type    = object({ cpu = optional(number, 2048), memory = optional(number, 8192), count = optional(number, 1) })
  default = {}
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.small"
}

variable "mail" {
  description = "The SMTP server. Its user and password go in the secret `provided`."
  type = object({
    host         = string
    port         = optional(number, 587)
    from_address = string
    from_name    = string
  })
}

variable "stripe_prices" {
  description = "The price of each plan in the payment provider."
  type        = object({ starter = string, pro = string, enterprise = string })
}

variable "signing_trust_bundle" {
  description = "Path of the PEM with the certification authorities the DGII accepts, as `npm run trust:build-ca-bundle` writes it."
  type        = string
}

variable "database_host" {
  description = "Another database than the one `foundation` created: one restored to a moment in time."
  type        = string
  default     = null
}

variable "extra_environment" {
  description = "Optional settings of the API (`.env.example`). Never a secret: they are in the state."
  type        = map(string)
  default     = {}
}

variable "extra_secrets" {
  description = "Names of optional secrets of the API, which must be in the secret `provided`."
  type        = set(string)
  default     = []
}

variable "metrics_collector_image" {
  description = "The AWS distribution of the OpenTelemetry collector, by digest. This one is v0.52.0."
  type        = string
  default     = "public.ecr.aws/aws-observability/aws-otel-collector@sha256:3e59ab30359e7593c4d43e990284a18641b0ffdc6eda557142014e3739c66923"
}
