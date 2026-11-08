"""Entry point for DDL generation (FR-010 - FR-022).

Generation only ever runs on a model with zero validation errors (FR-021); the API refuses such
models before calling it, and this function checks again so no caller can bypass the rule. The
output is text: nothing here opens a connection or executes SQL (FR-022, Constitution IV.3).
"""

from schema_engine.model.canonical import Model
from schema_engine.sqlgen.plan import build_plan
from schema_engine.sqlgen.render import render
from schema_engine.validation.engine import validate


class ModelHasErrorsError(ValueError):
    """Raised when asked to generate SQL for a model with validation errors."""


def generate_sql(model: Model) -> str:
    if any(issue.severity == "error" for issue in validate(model)):
        raise ModelHasErrorsError("the model has validation errors")
    return render(model, build_plan(model))
