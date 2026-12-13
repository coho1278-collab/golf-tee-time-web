# 골프 출발 계산기 (외부 웹 배포용)

피클 앱 없이 일반 웹 브라우저(카톡 링크 등)에서 누구나 바로 쓸 수 있는 버전입니다.
**카카오디벨로퍼스 `REST API 키` 딱 1개**만 있으면 주소 검색부터 자동차 경로 계산까지 전부 동작합니다.

## 1분 배포 방법 (Vercel 기준)

1. [카카오디벨로퍼스](https://developers.kakao.com)에서 만든 앱의 **[앱 설정] > [플랫폼 키] > REST API 키**를 복사합니다.
   - 주의: `JavaScript 키`가 아니라 **REST API 키**입니다.
2. [Vercel](https://vercel.com)에 로그인하고 **Add New > Project**에서 이 폴더(`golf-tee-time-web`)를 올립니다 (GitHub에 올리거나 Vercel CLI `npx vercel` 사용).
3. Vercel 프로젝트 설정의 **Environment Variables**에 아래 딱 하나만 추가하고 Deploy 하세요.
   - Name: `KAKAO_REST_API_KEY`
   - Value: 복사한 카카오 REST API 키
4. 생성된 `https://xxx.vercel.app` 주소를 카톡 등으로 공유하면 누구나 바로 사용할 수 있습니다!
