import base64
import pytest
from app import create_app, db, Message, Document, Submission

def cipher(text='Encrypted fixture content'):
    return {'iv': base64.b64encode(b'0'*12).decode(), 'data': base64.b64encode((text+' '*16).encode()).decode()}

PUBLIC = base64.b64encode(b'p'*422).decode()
WRAP = base64.b64encode(b'w'*384).decode()

def admit(teacher,student,room):
    req=student.call('/join',{'passkey':room['passkey']}).json['request_id']
    response=teacher.call(f"/rooms/{room['id']}/requests/{req}",{'public_key':PUBLIC,'envelope':WRAP})
    assert response.status_code==200

@pytest.fixture
def app(tmp_path):
    return create_app({'TESTING': True, 'SECRET_KEY': 'test-secret', 'SQLALCHEMY_DATABASE_URI': 'sqlite:///'+str(tmp_path/'test.sqlite'), 'RATELIMIT_ENABLED': False})

class Client:
    def __init__(self, app, role, name):
        self.client=app.test_client()
        self.csrf=self.client.get('/api/session').json['csrf']
        result=self.call('/signup', {'name':name, 'email':name+'@example.com', 'password':'safe-password-123', 'role':role,
                                     'public_key':PUBLIC, 'private_cipher':cipher()})
        assert result.status_code==200
        self.csrf=result.json['csrf']
    def call(self,path,body=None,method='POST'):
        return self.client.open('/api'+path,method=method,json=body,headers={'X-CSRF-Token':self.csrf})
    def get(self,path):
        return self.client.get('/api'+path)

@pytest.fixture
def classroom(app):
    teacher=Client(app,'teacher','teacher')
    student=Client(app,'student','student')
    outsider=Client(app,'teacher','outsider')
    room=teacher.call('/rooms',{'name':'Mathematics','key_check':cipher(),'envelope':WRAP}).json
    admit(teacher,student,room)
    return teacher,student,outsider,room['id']

def test_membership_roles_and_csrf(classroom):
    teacher,student,outsider,r=classroom
    task={'title':'Algebra','description':'Solve x+1=2','due':'2027-01-02'}
    assert student.call(f'/rooms/{r}/tasks',task).status_code==403
    assert outsider.get(f'/rooms/{r}/state').status_code==403
    assert outsider.call(f'/rooms/{r}/tasks',task).status_code==403
    assert teacher.client.post(f'/api/rooms/{r}/tasks',json=task).status_code==403
    assert student.call('/rooms',{'name':'No','key_check':cipher()}).status_code==403
    assert teacher.call(f'/rooms/{r}/tasks',task).status_code==200
    assert teacher.get(f'/rooms/{r}/state').headers['Cache-Control']=='no-store'

def test_four_digits_and_approval(app,monkeypatch):
    teacher=Client(app,'teacher','teacher')
    stranger=Client(app,'teacher','stranger')
    student=Client(app,'student','student')
    monkeypatch.setattr('app.secrets.randbelow',lambda _: 7)
    room=teacher.call('/rooms',{'name':'Class','key_check':cipher(),'envelope':WRAP}).json
    rid=room['id']
    assert room['passkey']=='0007' and 'code' not in room
    for pin in ['007', '00007', 'Abcd', 7, '１２３４', '0007 ', None]:
        assert student.call('/join',{'passkey':pin}).status_code==400
    assert student.call('/join',{'code':'0007'}).status_code==400
    assert student.call('/join',{'passkey':'9999'}).status_code==404
    body={'passkey':'0007'}
    req=student.call('/join',body).json
    assert not req['room'] and req==student.call('/join',body).json
    assert student.get('/rooms').json==[]
    assert student.get(f'/rooms/{rid}/state').status_code==403
    path=f"/rooms/{rid}/requests"
    assert student.get(path).status_code==stranger.get(path).status_code==403
    assert len(teacher.get(path).json)==1
    assert teacher.get('/notifications').json['items'][0]['kind']=='access'
    decision=path+'/'+str(req['request_id'])
    assert stranger.call(decision,{'decline':True}).status_code==403
    assert teacher.call(decision,{'public_key':'other','envelope':WRAP}).status_code==409
    assert teacher.call(decision,{'decline':True}).status_code==200
    assert student.get('/access/'+str(req['request_id'])).json['status']=='declined'
    assert student.get('/rooms').json==[]
    admit(teacher,student,room)
    assert student.call('/join',body).json['room']==rid
    assert student.get('/rooms').json[0]['passkey'] is None
    assert teacher.get(path).json==[]
    assert teacher.get('/notifications').json['items']==[]

def test_existing_room_upgrade(app):
    from app import Room, Member, Thread
    teacher=Client(app,'teacher','teacher')
    stranger=Client(app,'teacher','stranger')
    student=Client(app,'student','student')
    with app.app_context():
        room=Room(name='Legacy',teacher_id=1,code='ABCD123456',key_check=cipher())
        db.session.add(room)
        db.session.flush()
        rid=room.id
        db.session.add(Member(room_id=rid,user_id=1))
        db.session.add(Thread(room_id=rid,title='General discussion'))
        db.session.commit()
    path=f'/rooms/{rid}/upgrade'
    assert student.call('/join',{'code':'ABCD123456'}).status_code==400
    assert stranger.call(path,{'envelope':WRAP}).status_code==403
    assert teacher.call(path,{'envelope':'bad'}).status_code==400
    assert teacher.get('/rooms').json[0]['passkey'] is None
    assert teacher.call(path,{'envelope':WRAP}).status_code==200
    assert teacher.call(path,{'envelope':WRAP}).status_code==409
    room=teacher.get('/rooms').json[0]
    assert room['key_check']==cipher() and len(room['passkey'])==4
    admit(teacher,student,room)

def test_saved_chat_threads_pagination_and_documents(app,classroom):
    teacher,student,outsider,r=classroom
    thread=teacher.get(f'/rooms/{r}/state').json['thread_id']
    for i in range(53):
        assert student.call(f'/rooms/{r}/messages',{'thread_id':thread,'payload':cipher(str(i))}).status_code==200
    recent=teacher.get(f'/rooms/{r}/state').json
    assert recent['has_older'] and len(recent['messages'])==50
    older=teacher.get(f'/rooms/{r}/state?thread={thread}&before={recent["messages"][0]["id"]}').json
    assert len(older['messages'])==3
    new=student.call(f'/rooms/{r}/threads',{'title':'Exam preparation'}).json
    assert teacher.get(f'/rooms/{r}/state?thread={new["id"]}').json['messages']==[]
    payload={'metadata':cipher('name'), 'file':cipher('document')}
    doc=student.call(f'/rooms/{r}/documents',payload).json['id']
    assert teacher.get(f'/documents/{doc}').json==payload['file']
    assert outsider.get(f'/documents/{doc}').status_code==403
    with app.app_context():
        assert Message.query.count()==53
        assert Document.query.count()==1
        assert Document.query.first().content==base64.b64decode(payload['file']['data'])
    # A new application instance against the same file still has saved records.
    restarted=create_app({'TESTING':True,'SECRET_KEY':'test-secret','SQLALCHEMY_DATABASE_URI':app.config['SQLALCHEMY_DATABASE_URI'],'RATELIMIT_ENABLED':False})
    with restarted.app_context():
        assert Message.query.count()==53
        assert Document.query.count()==1

def test_task_submission_privacy_and_editing(classroom):
    teacher,student,outsider,r=classroom
    task={'title':'Algebra','description':'Solve x+1=2','due':'2027-01-02'}
    tid=teacher.call(f'/rooms/{r}/tasks',task).json['id']
    assert student.call(f'/tasks/{tid}/submit',cipher()).status_code==200
    assert teacher.call(f'/tasks/{tid}/submit',cipher()).status_code==403
    peer=Client(teacher.client.application,'student','peer')
    room=teacher.get('/rooms').json[0]
    admit(teacher,peer,room)
    saved = teacher.get(f'/rooms/{r}/state').json['tasks'][0]['submissions']
    assert len(saved)==1 and 'payload' not in saved[0]
    solution = f"/submissions/{saved[0]['id']}"
    assert teacher.get(solution).json == student.get(solution).json == cipher()
    assert peer.get(solution).status_code == outsider.get(solution).status_code == 403
    assert student.call(f'/tasks/{tid}/submit', cipher('replacement')).status_code == 200
    assert teacher.get(solution).json == cipher('replacement')
    assert len(teacher.get(f'/rooms/{r}/state').json['tasks'][0]['submissions'])==1
    assert peer.get(f'/rooms/{r}/state').json['tasks'][0]['submissions']==[]
    assert student.call(f'/rooms/{r}/tasks/{tid}',task,'PUT').status_code==403
    assert teacher.call(f'/rooms/{r}/tasks/{tid}',{**task,'title':'Updated'},'PUT').status_code==200
    assert student.call(f'/tasks/{tid}',method='DELETE').status_code==403
    assert teacher.call(f'/tasks/{tid}',method='DELETE').status_code==200
    assert student.get(solution).status_code == 404

def test_whiteboard_live_updates_and_ownership(classroom):
    teacher,student,outsider,r=classroom
    path = f'/rooms/{r}/board'
    assert student.get(path).json == {'version':0, 'payload':None}
    assert student.client.get('/api'+path, headers={'X-CSRF-Token':'old-session'}).status_code==403
    first = {'version':0, 'payload':cipher('first line')}
    assert student.call(path,first,'PUT').status_code == 403
    assert outsider.get(path).status_code == 403
    assert outsider.call(path,first,'PUT').status_code == 403
    assert teacher.call(path,first,'PUT').json == {'version':1}
    assert student.get(path).json == {**first,'version':1}
    assert student.get(path+'?since=1').json == {'version':1}
    second = {'version':1, 'payload':cipher('second line')}
    assert teacher.call(path,second,'PUT').json == {'version':2}
    assert teacher.call(path,first,'PUT').status_code == 409
    assert student.get(path+'?since=1').json == {**second,'version':2}

def test_notification_scope_and_read_state(classroom):
    teacher, student, outsider, r = classroom
    path = f'/rooms/{r}'
    thread = student.call(path+'/threads', {'title':'Revision'}).json['id']
    teacher.call(path+'/messages', {'thread_id':thread,'payload':cipher('private')})
    first = student.get('/notifications').json
    assert first['unread']==1 and first['items'][0]['target']==thread
    assert 'payload' not in first['items'][0]
    assert teacher.get('/notifications').json['unread']==0
    assert outsider.get('/notifications').json['items']==[]
    mark={'id':first['items'][0]['id'],'through':True}
    outsider.call('/notifications/read',mark)
    assert student.get('/notifications').json['unread']==1
    task=teacher.call(path+'/tasks',{'title':'Read','description':'Chapter 2','due':'2027-02-02'}).json['id']
    student.call('/notifications/read',mark)
    assert student.get('/notifications').json['unread']==1
    student.call(f'/tasks/{task}/submit',cipher())
    assert teacher.get('/notifications').json['items'][0]['kind']=='task'
    teacher.call(f'/tasks/{task}',method='DELETE')
    assert student.get('/notifications').json['unread']==0
    assert teacher.get('/notifications').json['items']==[]

def test_assignment_document_lifecycle(classroom):
    teacher,student,outsider,r=classroom
    path = f'/rooms/{r}/tasks'
    task = {'title':'Worksheet', 'due':'2027-01-15'}
    assert teacher.call(path, task).status_code == 400
    doc = {'metadata':cipher('worksheet.txt'), 'file':cipher('exercises')}
    tid = teacher.call(path, {**task, 'attachment':doc}).json['id']
    file_url = f'/tasks/{tid}/attachment'
    assert student.get(file_url).json == doc['file']
    assert outsider.get(file_url).status_code == 403
    assert student.call(f'{path}/{tid}',{**task, 'attachment':doc},'PUT').status_code == 403
    assert teacher.call(f'{path}/{tid}',task,'PUT').status_code == 200
    assert student.get(file_url).json == doc['file']
    assert teacher.call(f'{path}/{tid}',{**task, 'attachment':None},'PUT').status_code == 400
    assert student.get(file_url).json == doc['file']
    assert teacher.call(f'{path}/{tid}',{**task,'description':'Read chapter 1','attachment':None},'PUT').status_code == 200
    assert student.get(file_url).status_code == 404
    assert teacher.call(f'{path}/{tid}',{**task, 'attachment':doc},'PUT').status_code == 200
    assert teacher.call(f'/tasks/{tid}',method='DELETE').status_code == 200
    assert student.get(file_url).status_code == 404

def test_quiz_answer_secrecy_scoring_and_one_attempt(classroom):
    teacher,student,outsider,r=classroom
    quiz={'title':'Numbers','questions':[{'prompt':'2+2?','options':['1','2','3','4'],'answer':3}]}
    assert student.call(f'/rooms/{r}/quizzes',quiz).status_code==403
    qid=teacher.call(f'/rooms/{r}/quizzes',quiz).json['id']
    visible=student.get(f'/rooms/{r}/state').json['quizzes'][0]
    assert 'answer' not in visible['questions'][0]
    assert student.call(f'/quizzes/{qid}/attempt',{'answers':[]}).status_code==400
    assert student.call(f'/quizzes/{qid}/attempt',{'answers':[True]}).status_code==400
    assert student.call(f'/quizzes/{qid}/attempt',{'answers':[3]}).json=={'score':1,'total':1}
    assert student.call(f'/quizzes/{qid}/attempt',{'answers':[0]}).status_code==409
    assert teacher.call(f'/rooms/{r}/quizzes/{qid}',quiz,'PUT').status_code==409
    assert outsider.call(f'/quizzes/{qid}/attempt',{'answers':[3]}).status_code==403

def test_validation_ai_consent_and_login(classroom):
    teacher,student,_,r=classroom
    assert student.call(f'/rooms/{r}/summarize',{'text':'private'}).status_code==400
    assert student.call(f'/rooms/{r}/documents',{'metadata':cipher(),'file':{'iv':'invalid','data':'invalid'}}).status_code==400
    assert teacher.call(f'/rooms/{r}/tasks',{'title':'X','description':'Y','due':'not a date'}).status_code==400
    assert student.call('/logout',{}).status_code==200
    assert student.get('/rooms').status_code==401
    student.csrf=student.get('/session').json['csrf']
    assert student.call('/login',{'email':'student@example.com','password':'incorrect-password'}).status_code==401
    assert student.call('/login',{'email':'student@example.com','password':'safe-password-123'}).status_code==200

def test_ai_provider_success_and_failure(classroom,monkeypatch):
    teacher,student,_,r=classroom
    monkeypatch.setenv('GEMINI_API_KEY','test-key-not-real')
    class Response:
        def raise_for_status(self): pass
        def json(self): return {'candidates':[{'content':{'parts':[{'text':'Study notes.'}]}}]}
    calls=[]
    def post(*args,**kwargs):
        calls.append(kwargs)
        return Response()
    monkeypatch.setattr('app.requests.post',post)
    assert student.call(f'/rooms/{r}/summarize',{'text':'A private lesson','consent':True}).json=={'summary':'Study notes.'}
    assert calls[0]['json']['contents'][0]['parts'][0]['text']=='A private lesson'
    import requests
    def unavailable(*args,**kwargs): raise requests.Timeout()
    monkeypatch.setattr('app.requests.post',unavailable)
    assert student.call(f'/rooms/{r}/summarize',{'text':'A private lesson','consent':True}).status_code==502
