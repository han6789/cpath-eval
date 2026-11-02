"""真实外部集成验收；只提交下列自编写的公开探针代码，绝不在本机执行。"""

import argparse
import json
from app.adapters.judge0 import Judge0
from app.config import Settings


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    args = parser.parse_args()
    judge = Judge0(Settings(judge0_url=args.url))
    codes = {
        "correct": '#include <stdio.h>\nint main(void){int a,b;scanf("%d%d",&a,&b);printf("%d\\n",a+b);return 0;}',
        "wrong": '#include <stdio.h>\nint main(void){puts("0");return 0;}',
        "compile_error": "int main(void){ this is invalid C; }",
    }
    try:
        for label, code in codes.items():
            token = judge.submit(code, "2 3\n", "5\n", 2, 128000)
            result = judge.poll(token)
            print(
                json.dumps(
                    {
                        "probe": label,
                        "status": result.status,
                        "passed": result.passed,
                        "time": result.time,
                        "memory": result.memory,
                        "mode": "real_judge0",
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
            assert (
                result.status
                == {"correct": "Accepted", "wrong": "Wrong Answer", "compile_error": "Compilation Error"}[label]
            )
    finally:
        judge.close()


if __name__ == "__main__":
    main()
