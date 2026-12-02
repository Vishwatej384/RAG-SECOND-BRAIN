from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.deps import get_current_user
from backend.models import EvalRun, User
from backend.schemas import EvalRunOut, EvalRunRequest
from backend.services.evaluation import run_rag_evaluation

router = APIRouter(prefix="/api/eval", tags=["Evaluation"])


@router.get("/runs", response_model=list[EvalRunOut])
def list_eval_runs(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return db.scalars(
        select(EvalRun).where(EvalRun.user_id == current_user.id).order_by(EvalRun.created_at.desc())
    ).all()


@router.post("/run", response_model=EvalRunOut)
async def create_eval_run(
    payload: EvalRunRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return await run_rag_evaluation(db=db, user_id=current_user.id, req=payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Evaluation failed: {exc}") from exc


@router.delete("/runs/{run_id}")
def delete_eval_run(
    run_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    run = db.get(EvalRun, run_id)
    if not run or run.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Eval run not found")
    db.delete(run)
    db.commit()
    return {"deleted": True, "id": run_id}
