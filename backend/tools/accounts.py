"""Local operator provisioning; passwords are prompted, never command arguments."""

import argparse
from getpass import getpass

from sqlalchemy import delete, select

from app.db import SessionLocal
from app.models import AuthSession, Classroom, Enrollment, User
from app.schema_readiness import require_schema
from app.security import hash_password


def save_account(db, username, name, role, password):
    if not username.strip() or len(username) > 100 or not name.strip() or len(name) > 100:
        raise ValueError("用户名和姓名必须为1至100字符")
    if role not in {"student", "teacher", "admin"} or len(password) < 12:
        raise ValueError("角色无效或密码不足12位")
    if db.scalar(select(User).where(User.username == username)):
        raise ValueError("账户已存在；修改密码请使用 password 子命令")
    user = User(username=username, display_name=name, role=role, password_hash=hash_password(password))
    db.add(user)
    db.commit()
    return user.id


def enroll(db, username, class_id):
    user = db.scalar(select(User).where(User.username == username))
    if not user or user.role != "student" or not db.get(Classroom, class_id):
        raise ValueError("学生或教学班不存在")
    if not db.scalar(select(Enrollment).where(Enrollment.user_id == user.id, Enrollment.class_id == class_id)):
        db.add(Enrollment(user_id=user.id, class_id=class_id))
        db.commit()


def read_password():
    password = getpass("新密码（至少12位）: ")
    if password != getpass("再次输入: "):
        raise ValueError("两次密码不一致")
    if len(password) < 12:
        raise ValueError("密码至少12位")
    return password


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create")
    create.add_argument("--username", required=True)
    create.add_argument("--name", required=True)
    create.add_argument("--role", required=True, choices=["student", "teacher", "admin"])
    reset = commands.add_parser("password")
    reset.add_argument("--username", required=True)
    commands.add_parser("classes")
    join = commands.add_parser("enroll")
    join.add_argument("--username", required=True)
    join.add_argument("--class-id", required=True)
    args = parser.parse_args()
    try:
        with SessionLocal() as db:
            require_schema(db.connection(), columns=True)
            if args.command == "create":
                user_id = save_account(db, args.username, args.name, args.role, read_password())
                print(f"账户已创建: {user_id}")
            elif args.command == "password":
                user = db.scalar(select(User).where(User.username == args.username))
                if not user:
                    raise ValueError("账户不存在")
                user.password_hash = hash_password(read_password())
                db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
                db.commit()
                print("密码已更新，旧会话已失效")
            elif args.command == "classes":
                for row in db.scalars(select(Classroom).order_by(Classroom.created_at)):
                    print(f"{row.id}\t{row.title}\tcourse={row.course_id}")
            else:
                enroll(db, args.username, args.class_id)
                print("学生已加入教学班")
    except ValueError as exc:
        parser.exit(1, str(exc) + "\n")


if __name__ == "__main__":
    main()
